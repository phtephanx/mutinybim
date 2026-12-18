// SPDX-License-Identifier: Apache-2.0
import {
  cross, distance, dot, isLiveElement, lyingCorners, lyingMesh, outlineGeometry, partToWorld, resolveGeometry, sub, unit,
  type ModelState, type Vec2,
} from "@permitzip/bim-kernel";
import { convexBoundary } from "@permitzip/bim-lint";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { solidReadIssue } from "./insulation";
import { asRoof, roofFacets } from "./kinds";

type Elements = ModelState["elements"];
type PlanPoint = { readonly x: Measure; readonly y: Measure };
type Span = { from: number; to: number };
const EPS = 1e-6; // Numerical noise in mm, matching outlineGeometry.mergeSpans.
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
  /** Maximum lateral offset of each rim centre from the edge. Default 1 mm. */
  readonly alignmentTolerance?: Measure;
  /** Maximum height difference from the eave underside at either end. Default 1 mm. */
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
    const q = outline[(i + 1) % outline.length]!;
    return (distance(a, p) <= EPS && distance(b, q) <= EPS) || (distance(a, q) <= EPS && distance(b, p) <= EPS);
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
  const atLow = (p: Vec2) => Math.abs(dot(sub(p, face.low), face.rise)) <= EPS;
  if (!Number.isFinite(total) || total <= EPS || !hasEdge(roof.outline, a, b) ||
      !hasEdge(face.outline, a, b) || !atLow(a) || !atLow(b)) {
    return "Give both ends of one straight, low outside edge of the selected facet.";
  }
  return { a, dir: unit(sub(b, a)), total, z: level.elevationMm + roof.baseOffsetMm };
}

// One fixed section pushed along a line (parts.pieceAlong). Use the inner
// corners of the two flat lips, never the part anchor or its bounding box.
function gutterEnds(elements: Elements, id: string, holdsAll: (kind: string) => boolean) {
  const part = saved(elements, id);
  if (part?.kind !== "part" || part.planned !== undefined || part.host || part.planeId || part.mount || part.intakes ||
      ![part.position?.x, part.position?.y, part.rotationDeg, part.offsetMm].every(Number.isFinite)) return;
  const type = saved(elements, part.typeId), level = saved(elements, part.levelId);
  if (type?.kind !== "part_type" || level?.kind !== "level" || !Number.isFinite(level.elevationMm) ||
      solidReadIssue(elements, part, holdsAll)) return;
  const def = type.definition;
  const solid = def?.geometry?.[0];
  if (def?.model || def?.visualAsset || !Array.isArray(def?.geometry) || def.geometry.length !== 1 || solid?.kind !== "oriented_extrusion" ||
      !Array.isArray(solid.axis) || solid.axis.length !== 3 || !Array.from(solid.axis).every(Number.isFinite) ||
      !Number.isFinite(solid.height) || !Number.isFinite(solid.z) || !Array.isArray(solid.profile) ||
      solid.profile.length > 64 || !Array.from(solid.profile).every(p => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))) return;
  const [body] = resolveGeometry(def, part.values);
  if (body?.kind !== "lying_extrusion" || !body.frame || body.frame.z[2] <= EPS || !lyingMesh(body).exact) return;
  const { section } = body;
  const top = Math.max(...section.map(p => p.z));
  const lips = section.flatMap((p, i) => {
    const j = (i + 1) % section.length;
    return p.z === top && section[j]!.z === top ? [i, j] : [];
  }).sort((i, j) => section[i]!.y - section[j]!.y);
  if (lips.length !== 4 || section.filter(p => p.z === top).length !== 4 || section[lips[2]!]!.y - section[lips[1]!]!.y <= EPS) return;
  const corners = lyingCorners(body);
  return [0, section.length].map(offset => {
    const p = corners[offset + lips[1]!]!, q = corners[offset + lips[2]!]!;
    const xy = partToWorld(part, { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2 });
    return { ...xy, z: level.elevationMm + part.offsetMm + (p[2] + q[2]) / 2 };
  });
}

/** Measure the complement of the union, with exclusions taking precedence over coverage. */
export function checkGutterCoverage(elements: Elements, spec: GutterCoverageSpec, holdsAll: (kind: string) => boolean): GutterCoverage {
  if (!Array.isArray(spec?.gutterIds) || !spec.gutterIds.length || spec.gutterIds.length > 64 ||
      !Array.from(spec.gutterIds).every(id => typeof id === "string" && id.trim())) {
    return unknown("Name 1 to 64 saved gutter pieces.");
  }
  const alignment = tolerance(spec.alignmentTolerance), elevation = tolerance(spec.elevationTolerance), gap = tolerance(spec.gapTolerance);
  if (![alignment, elevation, gap].every(v => Number.isFinite(v) && v >= 0)) return unknown("Use finite, nonnegative lengths for the tolerances.");
  const edge = selectedEdge(elements, spec, holdsAll);
  if (typeof edge === "string") return unknown(edge);
  const { a, dir, total, z } = edge;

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
    if (!ends || !ends.every(p => [p.x, p.y, p.z].every(Number.isFinite))) {
      return unknown(`Read gutter ${id}, its type and level. Use a placed straight channel with one fixed section and two level lips.`);
    }
    const stations = ends.map(p => dot(sub(p, a), dir));
    const from = Math.max(0, Math.min(...stations)), to = Math.min(total, Math.max(...stations));
    if (to <= from || ends.some(p => Math.abs(cross(dir, sub(p, a))) > alignment + EPS || Math.abs(p.z - z) > elevation + EPS)) {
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
    if (span.from > cursor + EPS) gaps.push({ from: cursor, to: span.from });
    cursor = span.to;
  }
  if (total > cursor + EPS) gaps.push({ from: cursor, to: total });
  const uncoveredMm = sum(gaps);
  return {
    status: gaps.some(s => s.to - s.from > gap + EPS) ? "warning" : "pass",
    roofId: spec.roofId, facetIndex: spec.facetIndex, gutterIds, ignoredGutterIds,
    eaveLength: length(total), excludedLength: length(excludedMm),
    coveredLength: length(Math.max(0, total - excludedMm - uncoveredMm)), uncoveredLength: length(uncoveredMm),
    uncovered: gaps.map(s => ({ from: length(s.from), to: length(s.to), length: length(s.to - s.from) })),
    alignmentTolerance: length(alignment), elevationTolerance: length(elevation), gapTolerance: length(gap),
  };
}
