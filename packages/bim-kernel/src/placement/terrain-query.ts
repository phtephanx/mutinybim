import { elementKindTable, kernelKindRow, kernelKindRowKinds } from "../registry/element-kind-point";
import type { KindSurfaceQueryFace, SurfaceEvaluator, SurfaceProfilePiece, SurfaceSample } from "../registry/kind-row-faces";
import { combineSurfaceProfiles, PROFILE_EPS_MM } from "../surfaces/profile";
import { recordsOfKinds } from "../store";
import type { BimElement, ElementId, Vec2 } from "../types";

/**
 * Spatial elevation and slope queries over any registered element kind that
 * exposes a `surfaceQuery` face (`ElementKindItem.surfaceQuery`).
 *
 * Uses the kernel's chunk-indexed kind table (`recordsOfKinds`) rather than
 * scanning `Object.values(elements)`, and caches per-record evaluators per
 * `elements` map so path sampling stays fast across large surface meshes.
 */

type Elements = Readonly<Record<string, BimElement>>;

export interface SurfaceQueryOptions {
  /** Restrict the query to one specific element id. */
  readonly elementId?: ElementId;
  /** Restrict the query to specific element kinds. */
  readonly kinds?: readonly string[];
  /** Optional predicate to filter candidate surface records (for example by role or phase). */
  readonly filter?: (el: BimElement) => boolean;
  /** Selection rule when multiple surfaces overlap at `(xMm, yMm)`. Default: `"highest"`. */
  readonly pick?: "highest" | "lowest" | "first";
  /** Compute `slope` via `evaluator.slopeAt` when available. Default: true. */
  readonly includeSlope?: boolean;
}

interface CachedEvaluator {
  readonly face: KindSurfaceQueryFace;
  readonly evaluator: SurfaceEvaluator | null;
}

const evaluatorCache = new WeakMap<object, Map<string, CachedEvaluator>>();

function getEvaluator(elements: Elements, el: BimElement, face: KindSurfaceQueryFace): SurfaceEvaluator | null {
  let byId = evaluatorCache.get(elements);
  if (!byId) {
    byId = new Map();
    evaluatorCache.set(elements, byId);
  }
  const hit = byId.get(el.id);
  if (hit && hit.face === face) return hit.evaluator;
  const evaluator = face(el, elements);
  byId.set(el.id, { face, evaluator });
  return evaluator;
}

function queryableSurfaceFaces(): { readonly kinds: readonly string[]; readonly faces: ReadonlyMap<string, KindSurfaceQueryFace> } {
  const table = elementKindTable();
  const faces = new Map<string, KindSurfaceQueryFace>();
  for (const kind of table.kinds) {
    const face = table.row(kind)?.surfaceQuery;
    if (face) faces.set(kind, face);
  }
  for (const kind of kernelKindRowKinds()) {
    if (faces.has(kind)) continue;
    const face = kernelKindRow(kind)?.surfaceQuery;
    if (face) faces.set(kind, face);
  }
  return { kinds: [...faces.keys()], faces };
}

function candidateRecords(
  elements: Elements,
  faces: ReadonlyMap<string, KindSurfaceQueryFace>,
  allKinds: readonly string[],
  opts: SurfaceQueryOptions | undefined,
): readonly BimElement[] {
  if (opts?.elementId !== undefined) {
    const el = elements[opts.elementId];
    if (!el || !faces.has(el.kind)) return [];
    if (opts.kinds && !opts.kinds.includes(el.kind)) return [];
    if (opts.filter && !opts.filter(el)) return [];
    return [el];
  }
  const kinds = opts?.kinds ? allKinds.filter((k) => opts.kinds?.includes(k)) : allKinds;
  if (kinds.length === 0) return [];
  const records = recordsOfKinds(elements, kinds);
  return opts?.filter ? records.filter(opts.filter) : records;
}

function sampleFromCandidates(
  elements: Elements,
  records: readonly BimElement[],
  faces: ReadonlyMap<string, KindSurfaceQueryFace>,
  xMm: number,
  yMm: number,
  pick: "highest" | "lowest" | "first",
  includeSlope: boolean,
  stationMm?: number,
): SurfaceSample | null {
  let best: SurfaceSample | null = null;
  for (const el of records) {
    const face = faces.get(el.kind);
    if (!face) continue;
    const evaluator = getEvaluator(elements, el, face);
    if (!evaluator) continue;
    const b = evaluator.boundsMm();
    if (xMm < b.minX || xMm > b.maxX || yMm < b.minY || yMm > b.maxY) continue;
    const z = evaluator.elevationAt(xMm, yMm);
    if (z === null || !Number.isFinite(z)) continue;
    if (pick === "highest" && best !== null && z <= best.elevationMm) continue;
    if (pick === "lowest" && best !== null && z >= best.elevationMm) continue;
    const slope = includeSlope && evaluator.slopeAt ? (evaluator.slopeAt(xMm, yMm) ?? undefined) : undefined;
    best = {
      elementId: el.id,
      kind: el.kind,
      xMm,
      yMm,
      elevationMm: z,
      ...(slope !== undefined ? { slope } : {}),
      ...(stationMm !== undefined ? { stationMm } : {}),
    };
    if (pick === "first") return best;
  }
  return best;
}

/**
 * Query the elevation (and optional slope) of indexed `surfaceQuery` elements
 * at plan coordinates `(xMm, yMm)`. Returns null when no registered surface
 * covers that point.
 */
export function querySurfaceElevation(
  elements: Elements,
  xMm: number,
  yMm: number,
  opts?: SurfaceQueryOptions,
): SurfaceSample | null {
  if (!Number.isFinite(xMm) || !Number.isFinite(yMm)) return null;
  const { kinds, faces } = queryableSurfaceFaces();
  if (kinds.length === 0) return null;
  const records = candidateRecords(elements, faces, kinds, opts);
  if (records.length === 0) return null;
  return sampleFromCandidates(elements, records, faces, xMm, yMm, opts?.pick ?? "highest", opts?.includeSlope !== false);
}

/**
 * Sample surface elevations along a polyline `path` at regular `stepMm`
 * intervals (always including path vertices and endpoints). Points outside
 * every candidate surface are omitted from the returned samples.
 */
export function sampleSurfaceAlongPath(
  elements: Elements,
  path: readonly Vec2[],
  stepMm: number,
  opts?: SurfaceQueryOptions,
): SurfaceSample[] {
  if (path.length === 0 || !Number.isFinite(stepMm) || stepMm <= 0) return [];
  const { kinds, faces } = queryableSurfaceFaces();
  if (kinds.length === 0) return [];
  const records = candidateRecords(elements, faces, kinds, opts);
  if (records.length === 0) return [];
  const pick = opts?.pick ?? "highest";
  const includeSlope = opts?.includeSlope !== false;

  const out: SurfaceSample[] = [];
  let lastEmittedStation = -Infinity;
  const emit = (xMm: number, yMm: number, stationMm: number): void => {
    if (Math.abs(stationMm - lastEmittedStation) < 1e-6) return;
    lastEmittedStation = stationMm;
    const hit = sampleFromCandidates(elements, records, faces, xMm, yMm, pick, includeSlope, stationMm);
    if (hit) out.push(hit);
  };

  const first = path[0];
  if (!first || !Number.isFinite(first.x) || !Number.isFinite(first.y)) return out;
  emit(first.x, first.y, 0);

  let cumStation = 0;
  let nextStep = stepMm;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i];
    const b = path[i + 1];
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy);
    if (!Number.isFinite(segLen) || segLen < 1e-6) continue;
    const segEnd = cumStation + segLen;
    while (nextStep < segEnd - 1e-6) {
      const t = (nextStep - cumStation) / segLen;
      emit(a.x + dx * t, a.y + dy * t, nextStep);
      nextStep += stepMm;
    }
    if (Math.abs(nextStep - segEnd) <= 1e-6) {
      nextStep += stepMm;
    }
    cumStation = segEnd;
    emit(b.x, b.y, cumStation);
  }
  return out;
}

/** A line drawn on a surface's outer edge can round to just outside its box. The surface itself decides whether it is on it. */
const BOX_PAD_MM = 1e-3;

/**
 * The ground along the straight plan line from `a` to `b`, without sampling:
 * pieces in order, none overlapping, split where one surface passes another
 * under `pick`. A stretch between pieces has no surface. Conflicting faces of
 * one surface keep the first face's heights but flag the affected stretch.
 * Null for a zero-length line or a nearby point-only evaluator.
 */
export function surfaceProfileAlong(
  surfaces: readonly SurfaceEvaluator[],
  a: Vec2,
  b: Vec2,
  pick: "highest" | "lowest" | "first" = "highest",
): readonly SurfaceProfilePiece[] | null {
  const lengthMm = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(lengthMm > PROFILE_EPS_MM && Number.isFinite(lengthMm))) return null;
  const profiles: (readonly SurfaceProfilePiece[])[] = [];
  for (const evaluator of surfaces) {
    const box = evaluator.boundsMm();
    if (Math.max(a.x, b.x) < box.minX - BOX_PAD_MM || Math.min(a.x, b.x) > box.maxX + BOX_PAD_MM) continue;
    if (Math.max(a.y, b.y) < box.minY - BOX_PAD_MM || Math.min(a.y, b.y) > box.maxY + BOX_PAD_MM) continue;
    if (!evaluator.profileAlong) return null;
    profiles.push(evaluator.profileAlong(a, b));
  }
  return combineSurfaceProfiles(profiles, lengthMm, pick);
}

/** `surfaceProfileAlong` over the model's indexed `surfaceQuery` elements, chosen as `querySurfaceElevation` chooses them. */
export function querySurfaceProfile(
  elements: Elements,
  a: Vec2,
  b: Vec2,
  opts?: Omit<SurfaceQueryOptions, "includeSlope">,
): readonly SurfaceProfilePiece[] | null {
  const { kinds, faces } = queryableSurfaceFaces();
  const surfaces: SurfaceEvaluator[] = [];
  for (const el of candidateRecords(elements, faces, kinds, opts)) {
    const face = faces.get(el.kind);
    const evaluator = face ? getEvaluator(elements, el, face) : null;
    if (evaluator) surfaces.push(evaluator);
  }
  return surfaceProfileAlong(surfaces, a, b, opts?.pick);
}

export type { SurfaceSample };
