// SPDX-License-Identifier: Apache-2.0
import {
  cross, distance, dot, isLiveElement, lyingCorners, lyingMesh, outlineGeometry, partToWorld, perp, resolveGeometry, signedPolygonArea, sub, unit,
  type ModelState, type PartTypeDefinition, type Vec2,
} from "@permitzip/bim-kernel";
import { convexBoundary } from "@permitzip/bim-lint";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { solidReadIssue } from "./insulation";
import { asRoof, roofFacets } from "./kinds";

type Elements = ModelState["elements"];
type PlanPoint = { readonly x: Measure; readonly y: Measure };
type Span = { from: number; to: number };
const EPS = 1e-6; // Numerical noise in mm, matching outlineGeometry.mergeSpans.
// Plan points are saved to 0.001 mm, so two points of one slanted line can
// each lie off it by under one step. This never widens the user's tolerances.
const JOIN = 0.002;
const length = (mm: number) => measure("length", mm, "mm");
const mm = (m: Measure) => m?.kind === "length" && Number.isFinite(m.value) ? measureIn(m, "mm") : NaN;
const tolerance = (m?: Measure) => m === undefined ? 1 : mm(m);
const point = (p: PlanPoint) => ({ x: mm(p?.x), y: mm(p?.y) });
const unknown = (reason: string): GutterCoverage => ({ status: "not_verified", reason });

export interface GutterCoverageSpec {
  readonly roofId: string;
  /** Zero-based index in the native roof facets. */
  readonly facetIndex: number;
  /** Both end points of the low outer edge, in either direction. */
  readonly eave: { readonly start: PlanPoint; readonly end: PlanPoint };
  readonly gutterIds: readonly string[];
  /** Increasing distances along the eave from start. */
  readonly exclusions?: readonly { readonly from: Measure; readonly to: Measure }[];
  /** Designed rim centre: distance outside the edge and above the eave underside. Default 0 for both. */
  readonly rim?: { readonly outward: Measure; readonly above: Measure };
  /** Maximum lateral offset of each rim centre from its designed line. Default 1 mm. */
  readonly alignmentTolerance?: Measure;
  /** Maximum height difference from the designed rim at either end. Default 1 mm. */
  readonly elevationTolerance?: Measure;
  /** Maximum length of each uncovered interval. Default 1 mm. */
  readonly gapTolerance?: Measure;
}

export type GutterCoverage =
  | { readonly status: "not_verified"; readonly reason: string }
  | {
      readonly status: "pass" | "warning";
      readonly roofId: string;
      readonly facetIndex: number;
      readonly gutterIds: readonly string[];
      readonly ignoredGutterIds: readonly string[];
      readonly eaveLength: Measure;
      readonly excludedLength: Measure;
      readonly coveredLength: Measure;
      readonly uncoveredLength: Measure;
      readonly uncovered: readonly { readonly from: Measure; readonly to: Measure; readonly length: Measure }[];
      readonly rim: { readonly outward: Measure; readonly above: Measure };
      readonly alignmentTolerance: Measure;
      readonly elevationTolerance: Measure;
      readonly gapTolerance: Measure;
    };

function saved(elements: Elements, id: string) {
  const el = typeof id === "string" && id.trim() && Object.hasOwn(elements, id) ? elements[id] : undefined;
  return el && isLiveElement(el) && el.id === id ? el : undefined;
}

function hasEdge(outline: readonly Vec2[], a: Vec2, b: Vec2) {
  return outline.some((p, i) => {
    const q = outline[(i + 1) % outline.length];
    return q && ((distance(a, p) <= JOIN && distance(b, q) <= JOIN) || (distance(a, q) <= JOIN && distance(b, p) <= JOIN));
  });
}

function selectedEdge(elements: Elements, spec: GutterCoverageSpec, holdsAll: (kind: string) => boolean) {
  const el = saved(elements, spec.roofId);
  const roof = el && asRoof(el);
  if (!roof || !el || !(roof.thicknessMm > 0) || roof.outline.length > 64 || !convexBoundary(roof.outline) ||
      ("form" in el && !roof.form) || ("baseOffsetMm" in el && !Number.isFinite(el.baseOffsetMm)) ||
      roof.form === "flat" || !roof.slope || roof.slope.rise <= 0) {
    return "Choose a saved pitched roof with a convex outline of 3 to 64 corners.";
  }
  const problem = solidReadIssue(elements, el, holdsAll);
  if (problem) return problem;
  const level = saved(elements, roof.levelId);
  if (level?.kind !== "level" || !Number.isFinite(level.elevationMm + roof.baseOffsetMm)) return "Read the roof level and its elevation.";
  const facets = roofFacets(roof);
  const face = Number.isInteger(spec.facetIndex) && facets[spec.facetIndex];
  if (!face || (roof.form === "gable" && facets.length !== 2) || (roof.form === "hip" && facets.length !== 4)) {
    return "Give a valid roof facetIndex, starting at zero.";
  }
  const a = point(spec.eave?.start), b = point(spec.eave?.end);
  const total = distance(a, b);
  // A ridge can be level too. Require an actual outside edge at the low
  // datum of this face. User tolerances never choose or move the eave.
  const uphill = unit(face.rise);
  const atLow = (p: Vec2) => Math.abs(dot(sub(p, face.low), uphill)) <= JOIN;
  if (!Number.isFinite(total) || total <= EPS || !hasEdge(roof.outline, a, b) ||
      !hasEdge(face.outline, a, b) || !atLow(a) || !atLow(b)) {
    return "Give both ends of one straight, low outside edge of the selected facet.";
  }
  const dir = unit(sub(b, a));
  return { a, dir, outward: dot(perp(dir), uphill) > 0 ? -1 : 1, total, z: level.elevationMm + roof.baseOffsetMm };
}

type Point3 = readonly [number, number, number];
const finite = (values: unknown, count: number) => Array.isArray(values) && values.length === count && Array.from(values).every(Number.isFinite);
const fixedProfile = (profile: unknown) => Array.isArray(profile) && profile.length <= 64 && Array.from(profile).every(p => finite(p, 2));

// One fixed section pushed along a line (parts.pieceAlong). Use the inner
// corners of the two flat lips, never the part anchor or its bounding box.
function channelRim(def: PartTypeDefinition, values: Parameters<typeof resolveGeometry>[1]): Point3[] | undefined {
  const [solid] = def.geometry;
  if (solid?.kind !== "oriented_extrusion" || !finite(solid.axis, 3) ||
      !Number.isFinite(solid.height) || !Number.isFinite(solid.z) || !fixedProfile(solid.profile)) return;
  const [body] = resolveGeometry(def, values);
  if (body?.kind !== "lying_extrusion" || !body.frame || body.frame.z[2] <= EPS || !lyingMesh(body).exact) return;
  const { section } = body;
  const top = Math.max(...section.map(p => p.z));
  const lips = section.flatMap((p, i) => {
    const j = (i + 1) % section.length, q = section[j];
    return p.z === top && q?.z === top ? [{ i, y: p.y }, { i: j, y: q.y }] : [];
  }).sort((p, q) => p.y - q.y);
  const [, left, right] = lips;
  if (lips.length !== 4 || section.filter(p => p.z === top).length !== 4 || !left || !right || right.y - left.y <= EPS) return;
  const corners = lyingCorners(body);
  return [0, section.length].flatMap((offset): Point3[] => {
    const p = corners[offset + left.i], q = corners[offset + right.i];
    return p && q ? [[(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]] : [];
  });
}

// A trough of flat plates along the type's x axis: two full-length sides, at
// most two thin end plates between them, and a floor under the whole opening.
// The floor may leave out no more than its round outlets. The ends are those
// of the sides, so an end plate at the corner of the roof is no gap.
function plateRim(def: PartTypeDefinition, values: Parameters<typeof resolveGeometry>[1]): Point3[] | undefined {
  if (def.geometry.length > 16 || !def.geometry.every(g => g?.kind === "box" ? finite(g.center, 3) && finite(g.size, 3)
    : g?.kind === "extrusion" && Number.isFinite(g.z) && Number.isFinite(g.height) && fixedProfile(g.profile))) return;
  const plates = resolveGeometry(def, values).flatMap(body => {
    if (body.kind === "box") {
      const [x, y, z] = body.center, [dx, dy, dz] = body.size;
      return [{ box: true, x0: x - dx / 2, x1: x + dx / 2, y0: y - dy / 2, y1: y + dy / 2, z0: z - dz / 2, z1: z + dz / 2, area: dx * dy }];
    }
    if (body.kind !== "extrusion") return [];
    const xs = body.profile.map(p => p.x), ys = body.profile.map(p => p.y);
    return [{ box: false, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys),
      z0: body.z, z1: body.z + body.height, area: Math.abs(signedPolygonArea(body.profile)) }];
  });
  if (plates.length !== def.geometry.length || !plates.every(p => p.x1 - p.x0 > EPS && p.y1 - p.y0 > EPS && p.z1 - p.z0 > EPS)) return;
  const same = (p: number, q: number) => Math.abs(p - q) <= EPS;
  const top = Math.max(...plates.map(p => p.z1)), x0 = Math.min(...plates.map(p => p.x0)), x1 = Math.max(...plates.map(p => p.x1));
  const rim = plates.filter(p => same(p.z1, top)), floor = plates.filter(p => !same(p.z1, top));
  const sides = rim.filter(p => same(p.x0, x0) && same(p.x1, x1)).sort((p, q) => p.y0 - q.y0);
  const [left, right] = sides;
  if (sides.length !== 2 || !left || !right || !rim.every(p => p.box) || right.y0 - left.y1 <= EPS || !same(left.z0, right.z0)) return;
  const thin = Math.max(left.y1 - left.y0, right.y1 - right.y0);
  const ends = rim.filter(p => p !== left && p !== right);
  if (ends.length > 2 || !ends.every(p => (same(p.x0, x0) || same(p.x1, x1)) && p.x1 - p.x0 <= thin + EPS &&
      p.y0 >= left.y1 - EPS && p.y1 <= right.y0 + EPS)) return;
  if (!floor.length || !floor.every(p => same(p.z1, left.z0))) return;
  const y0 = Math.min(...floor.map(p => p.y0)), y1 = Math.max(...floor.map(p => p.y1));
  const open = (x1 - x0) * (y1 - y0) - floor.reduce((n, p) => n + p.area, 0);
  const outlets = (Array.isArray(def.connectors) ? def.connectors : []).reduce((n, c) =>
    c.shape === "round" && c.direction?.[2] === -1 && typeof c.diameter === "number" ? n + Math.PI * (c.diameter / 2) ** 2 : n, 0);
  if (!same(Math.min(...floor.map(p => p.x0)), x0) || !same(Math.max(...floor.map(p => p.x1)), x1) ||
      y0 > left.y1 + EPS || y1 < right.y0 - EPS || open < -1 || open > outlets + 1) return; // Areas to 1 mm2.
  const y = (left.y1 + right.y0) / 2;
  return [[x0, y, top], [x1, y, top]];
}

function gutterEnds(elements: Elements, id: string, holdsAll: (kind: string) => boolean) {
  const part = saved(elements, id);
  if (part?.kind !== "part" || part.planned !== undefined || part.host || part.planeId || part.mount || part.intakes ||
      ![part.position?.x, part.position?.y, part.rotationDeg, part.offsetMm].every(Number.isFinite)) return;
  const type = saved(elements, part.typeId), level = saved(elements, part.levelId);
  if (type?.kind !== "part_type" || level?.kind !== "level" || !Number.isFinite(level.elevationMm) ||
      solidReadIssue(elements, part, holdsAll)) return;
  const def = type.definition;
  if (!def || def.model || def.visualAsset || !Array.isArray(def.geometry)) return;
  const rim = def.geometry.length === 1 ? channelRim(def, part.values) : plateRim(def, part.values);
  return rim?.map(([x, y, z]) => ({ ...partToWorld(part, { x, y }), z: level.elevationMm + part.offsetMm + z }));
}

/** Measure the complement of the union, with exclusions taking precedence over coverage. */
export function checkGutterCoverage(elements: Elements, spec: GutterCoverageSpec, holdsAll: (kind: string) => boolean): GutterCoverage {
  if (!Array.isArray(spec?.gutterIds) || !spec.gutterIds.length || spec.gutterIds.length > 64 ||
      !Array.from(spec.gutterIds).every(id => typeof id === "string" && id.trim())) {
    return unknown("Name 1 to 64 saved gutter pieces.");
  }
  const alignment = tolerance(spec.alignmentTolerance), elevation = tolerance(spec.elevationTolerance), gap = tolerance(spec.gapTolerance);
  if (![alignment, elevation, gap].every(v => Number.isFinite(v) && v >= 0)) return unknown("Use finite, nonnegative lengths for the tolerances.");
  const rimOut = spec.rim === undefined ? 0 : mm(spec.rim?.outward), rimAbove = spec.rim === undefined ? 0 : mm(spec.rim?.above);
  if (!Number.isFinite(rimOut) || !Number.isFinite(rimAbove)) return unknown("Give both rim.outward and rim.above as lengths, or leave rim out.");
  const edge = selectedEdge(elements, spec, holdsAll);
  if (typeof edge === "string") return unknown(edge);
  const { a, dir, outward, total, z } = edge;

  const exclusions = spec.exclusions === undefined ? [] : spec.exclusions;
  if (!Array.isArray(exclusions) || exclusions.length > 64) return unknown("Give at most 64 exclusion intervals.");
  const excluded: Span[] = [];
  for (const interval of exclusions) {
    const from = mm(interval?.from), to = mm(interval?.to);
    if (!(from >= 0 && from < total && to > from && to <= total + EPS)) return unknown("Give increasing exclusion distances within the eave, measured from its start.");
    excluded.push({ from, to: Math.min(total, to) });
  }

  const gutterIds = [...new Set(spec.gutterIds)].sort();
  const ignoredGutterIds: string[] = [];
  const pieces: Span[] = [];
  for (const id of gutterIds) {
    const ends = gutterEnds(elements, id, holdsAll);
    if (ends?.length !== 2 || !ends.every(p => [p.x, p.y, p.z].every(Number.isFinite))) {
      return unknown(`Read gutter ${id}, its type and level. Use a placed straight channel with one fixed section and two level lips, or a trough of flat plates with a closed floor.`);
    }
    const stations = ends.map(p => dot(sub(p, a), dir));
    const from = Math.max(0, Math.min(...stations)), to = Math.min(total, Math.max(...stations));
    if (to <= from || ends.some(p => Math.abs(outward * cross(dir, sub(p, a)) - rimOut) > alignment + EPS || Math.abs(p.z - z - rimAbove) > elevation + EPS)) {
      ignoredGutterIds.push(id);
    } else {
      pieces.push({ from, to });
    }
  }

  const sum = (spans: Span[]) => spans.reduce((n, s) => n + (s.to - s.from), 0);
  const excludedMm = sum(outlineGeometry.mergeSpans(excluded, total));
  // These spans were clipped before merging. The two end gaps stay separate.
  let cursor = 0;
  const gaps: Span[] = [];
  for (const span of outlineGeometry.mergeSpans([...pieces, ...excluded], total)) {
    if (span.from > cursor + JOIN) gaps.push({ from: cursor, to: span.from });
    cursor = span.to;
  }
  if (total > cursor + JOIN) gaps.push({ from: cursor, to: total });
  const uncoveredMm = sum(gaps);
  return {
    status: gaps.some(s => s.to - s.from > gap + EPS) ? "warning" : "pass",
    roofId: spec.roofId, facetIndex: spec.facetIndex, gutterIds, ignoredGutterIds,
    eaveLength: length(total), excludedLength: length(excludedMm),
    coveredLength: length(Math.max(0, total - excludedMm - uncoveredMm)), uncoveredLength: length(uncoveredMm),
    uncovered: gaps.map(s => ({ from: length(s.from), to: length(s.to), length: length(s.to - s.from) })),
    rim: { outward: length(rimOut), above: length(rimAbove) },
    alignmentTolerance: length(alignment), elevationTolerance: length(elevation), gapTolerance: length(gap),
  };
}
