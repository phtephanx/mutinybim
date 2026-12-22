import { elementsOfKind, modelToShared, sharedToModel, siteOf, type BimElement, type ModelState, type SiteFrame } from "@permitzip/bim-kernel";
import { aabbOfPoints, measurePair, type Aabb, type Convex, type P3 } from "./geometry/convex";
import { elementShape } from "./shapes";

type Precision = "native_solids" | "bounds_only" | "unavailable";
interface Coverage {
  readonly id: string;
  readonly version: number | null;
  readonly kind: string | null;
  readonly precision: Precision;
  readonly reason?: "not_in_snapshot" | "no_supported_body" | "unreadable_body" | "approximate_shape";
  readonly boundsMm?: Aabb;
}
interface Body {
  readonly coverage: Coverage;
  readonly bounds: Aabb | null;
  readonly pieces: readonly Convex[];
}
type Candidate = {
  readonly firstId: string;
  readonly secondId: string;
  readonly section?: "both_bounds" | "first_bounds" | "second_bounds" | "neither_bounds";
} & (
  | { readonly relation: "overlap"; readonly depthMm: number }
  | { readonly relation: "gap"; readonly gapMm: number }
  | { readonly relation: "possible_proximity"; readonly boundsGapMm: number }
);

function datum(site: SiteFrame) {
  const { crsCode, horizontalDatum, verticalDatum, linearUnit, gridScaleFactor } = site.crs ?? {};
  if (!crsCode?.trim() || !horizontalDatum?.trim() || !verticalDatum?.trim() || !linearUnit || (gridScaleFactor ?? 1) !== 1) {
    throw new Error("Both saved sites need the same named CRS, horizontal and vertical datums, and units at scale 1. This check does not reproject.");
  }
  return { crsCode, horizontalDatum, verticalDatum, linearUnit };
}

function frameTransform(from: SiteFrame, to: SiteFrame) {
  const at = sharedToModel(to, modelToShared(from, { x: 0, y: 0, z: 0 }));
  const radians = (from.trueNorthDeg - to.trueNorthDeg) * Math.PI / 180;
  const c = Math.cos(radians), s = Math.sin(radians);
  const dir = (v: P3): P3 => ({ x: c * v.x - s * v.y, y: s * v.x + c * v.y, z: v.z });
  const point = (p: P3): P3 => {
    const v = dir(p);
    return { x: at.x + v.x, y: at.y + v.y, z: at.z + v.z };
  };
  return { at, dir, point };
}

function finite(p: P3): boolean {
  return [p.x, p.y, p.z].every(Number.isFinite);
}

function corners(box: Aabb): P3[] {
  return [box.min.x, box.max.x].flatMap((x) => [box.min.y, box.max.y].flatMap((y) => [box.min.z, box.max.z].map((z) => ({ x, y, z }))));
}

function aabbGap(a: Aabb, b: Aabb): number {
  const gap = (axis: keyof P3) => Math.max(0, a.min[axis] - b.max[axis], b.min[axis] - a.max[axis]);
  return Math.hypot(gap("x"), gap("y"), gap("z"));
}

function bodies(model: ModelState, ids: readonly string[], transform: ReturnType<typeof frameTransform>): Body[] {
  const levelNames = new Map<string, number | null>();
  for (const level of elementsOfKind(model.elements, "level")) {
    levelNames.set(level.name, levelNames.has(level.name) ? null : level.elevationMm);
  }
  const puncturedWalls = new Set(elementsOfKind(model.elements, "opening").map((el) => el.hostId));
  // Use only known native clash solids. A wall with holes, round run, or a
  // body whose height was guessed from a missing level must stay approximate.
  const exact = (el: BimElement) => el.kind === "wall"
    ? !el.bodyProfile && el.height > 0 && !puncturedWalls.has(el.id)
    : el.kind === "run_segment" && el.domain === "duct" && el.size.shape === "rect" && !el.flex
      && Math.abs(el.start.z - el.end.z) < 1e-6 && model.elements[el.levelId]?.kind === "level";

  return [...ids].sort().map((id) => {
    const el = Object.hasOwn(model.elements, id) ? model.elements[id] : undefined;
    const payload = { id, version: el?.version ?? null, kind: el?.kind ?? null };
    const unavailable = (reason: Coverage["reason"]): Body => ({
      coverage: { ...payload, precision: "unavailable", reason }, bounds: null, pieces: [],
    });
    if (!el || ("deleted" in el && el.deleted)) return unavailable("not_in_snapshot");
    try {
      const shape = elementShape(model.elements, el, (name) => levelNames.get(name) ?? null);
      if (!shape) return unavailable("no_supported_body");
      if (shape.layer === undefined && exact(el)) {
        const pieces = shape.pieces().map((piece) => ({
          points: piece.points.map(transform.point), edges: piece.edges.map(transform.dir), normals: piece.normals.map(transform.dir),
        }));
        const points = pieces.flatMap((piece) => piece.points);
        if (points.length && points.every(finite)) {
          const bounds = aabbOfPoints(points);
          return { coverage: { ...payload, precision: "native_solids", boundsMm: bounds }, bounds, pieces };
        }
      }
      const bounds = corners(shape.box).map(transform.point);
      if (bounds.every(finite)) {
        const box = aabbOfPoints(bounds);
        return { coverage: { ...payload, precision: "bounds_only", reason: "approximate_shape", boundsMm: box }, bounds: box, pieces: [] };
      }
    } catch {
      // not skipped: the body is listed as unreadable below, never as a measured result
    }
    return unavailable("unreadable_body");
  });
}

function sectionOf(first: Aabb, second: Aabb, elevation: number): NonNullable<Candidate["section"]> {
  const intersects = (box: Aabb) => box.min.z <= elevation && elevation <= box.max.z;
  return intersects(first) ? (intersects(second) ? "both_bounds" : "first_bounds")
    : intersects(second) ? "second_bounds" : "neither_bounds";
}

/** Compare only nominated bodies in the first saved model's native frame. No candidate list is a clearance certificate. */
export function compareSharedSiteClashes(
  first: ModelState, second: ModelState, firstIds: readonly string[], secondIds: readonly string[], searchMm: number, sectionZMm?: number,
) {
  if (first.modelId === second.modelId) throw new Error("Choose two separate native discipline models.");
  for (const ids of [firstIds, secondIds]) {
    if (ids.length < 1 || ids.length > 64 || new Set(ids).size !== ids.length || ids.some((id) => !id.trim())) {
      throw new Error("Provide 1 to 64 distinct saved element IDs per discipline.");
    }
  }
  if (!Number.isFinite(searchMm) || searchMm <= 0 || searchMm > 1000) throw new Error("Use a positive search distance up to 1000 mm.");
  if (sectionZMm !== undefined && !Number.isFinite(sectionZMm)) throw new Error("Give a finite section elevation in millimetres.");
  const a = siteOf(first), b = siteOf(second);
  const metadata = datum(a), counterpart = datum(b);
  if (Object.keys(metadata).some((key) => metadata[key as keyof typeof metadata] !== counterpart[key as keyof typeof metadata])) {
    throw new Error("The saved coordinate systems, datums or units differ. No geometry comparison was made.");
  }
  const transform = frameTransform(b, a), identity = frameTransform(a, a);
  if (!finite(transform.at) || !finite(identity.at) || !Number.isFinite(a.trueNorthDeg) || !Number.isFinite(b.trueNorthDeg)) {
    throw new Error("The saved site transform is not finite.");
  }
  const firstBodies = bodies(first, firstIds, identity), secondBodies = bodies(second, secondIds, transform);
  const candidates: Candidate[] = [];
  let exactPairs = 0, boundedPairs = 0, unavailablePairs = 0;
  for (const u of firstBodies) for (const v of secondBodies) {
    if (!u.bounds || !v.bounds) { unavailablePairs++; continue; }
    const approx = !u.pieces.length || !v.pieces.length;
    if (approx) boundedPairs++;
    else exactPairs++;
    const boundsGapMm = aabbGap(u.bounds, v.bounds);
    if (boundsGapMm > searchMm) continue;
    const ids: Pick<Candidate, "firstId" | "secondId" | "section"> = {
      firstId: u.coverage.id, secondId: v.coverage.id,
      ...(sectionZMm === undefined ? {} : { section: sectionOf(u.bounds, v.bounds, sectionZMm) }),
    };
    if (approx) {
      candidates.push({ ...ids, relation: "possible_proximity", boundsGapMm });
      continue;
    }
    const measure = measurePair(u.pieces, v.pieces, searchMm + 1e-6);
    if (measure.kind === "overlap" && measure.depthMm > 1e-6) candidates.push({ ...ids, relation: "overlap", depthMm: measure.depthMm });
    else if (measure.kind === "gap" && measure.gapMm <= searchMm) candidates.push({ ...ids, relation: "gap", gapMm: measure.gapMm });
    else if (measure.kind === "overlap") candidates.push({ ...ids, relation: "gap", gapMm: 0 });
  }
  return {
    scope: "selected_cross_source_candidates_not_clearance" as const,
    frame: { referenceModelId: first.modelId, metadata, secondOriginMm: transform.at, rotationDeg: b.trueNorthDeg - a.trueNorthDeg },
    searchMm,
    ...(sectionZMm === undefined ? {} : { sectionZMm }),
    first: { modelId: first.modelId, revision: first.revision, coverage: firstBodies.map((body) => body.coverage) },
    second: { modelId: second.modelId, revision: second.revision, coverage: secondBodies.map((body) => body.coverage) },
    pairs: { exact: exactPairs, boundsOnly: boundedPairs, unavailable: unavailablePairs }, candidates,
  };
}
