import { partBaseMm } from "../spatial";
import { localBounds, partToWorld, resolveDim, resolveGeometry, type ResolvedPrimitive, type Vec3 } from "../parts";
import { placedGeometry } from "../part-placed";
import type { ModelState, PartInstance } from "../types";
import { elementsOfKind, isLiveElement } from "../store";
import { resolvePartModel } from "./resolve";
import { boundsOf } from "./resolve-common";
import { MESH_FILE_FORMAT, meshFileBodyOf, meshFileInfoOf, meshFileLoaded } from "./mesh-file";
import type { RigidContactObstacle } from "./rigid-contact";

import { enclosurePad, overlaps, travelCopies, type TravelBounds as Bounds, type TravelQuery } from "./travel-instances";
const cornerOrder = [0, 1, 3, 2, 4, 5, 7, 6] as const;

/** A primitive's world enclosure. Only a native box has this solid boundary. */
function placedBox(part: PartInstance, base: number, box: Bounds): Vec3[] {
  return cornerOrder.map(mask => {
    const x = (mask & 1 ? box.max : box.min)[0];
    const y = (mask & 2 ? box.max : box.min)[1];
    const z = (mask & 4 ? box.max : box.min)[2];
    const xy = partToWorld(part, { x, y });
    return [xy.x, xy.y, base + z];
  });
}

/** World enclosure for a missing mesh body, for ruling out distant objects only.
 * An intersection with this box supplies no evidence of contact or solid volume. */
export function unloadedMeshBoundsMm(model: ModelState, part: PartInstance) {
  if (part.planned !== undefined || part.mount || part.curbMm || part.intakes || part.positionId) return null;
  const type = model.elements[part.typeId];
  const level = model.elements[part.levelId];
  if (type?.kind !== "part_type" || level?.kind !== "level" || type.definition.connectors.some(c => c.intake)) return null;
  const body = meshFileBodyOf(type.definition);
  if (!body || body.mmPerUnit !== 1 || body.upAxis !== "z" || meshFileLoaded(type.definition)) return null;
  const file = model.elements[body.fileId];
  const info = meshFileInfoOf(file);
  if (file?.id !== body.fileId || !info || info.digest !== body.contentHash || info.unit !== "mm" || info.format !== MESH_FILE_FORMAT) return null;
  const box = info.bounds;
  if (!box || !Array.isArray(box.min) || !Array.isArray(box.max) || box.min.length !== 3 || box.max.length !== 3) return null;
  for (const axis of [0, 1, 2] as const) {
    const lo = box.min[axis], hi = box.max[axis];
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
  }
  const vertices = placedBox(part, partBaseMm(model, part), box);
  if (!vertices.every(v => v.every(Number.isFinite))) return null;
  const { min, max } = boundsOf(vertices);
  const pad = enclosurePad({ min, max });
  return {
    min: { x: min[0] - pad, y: min[1] - pad, z: min[2] - pad },
    max: { x: max[0] + pad, y: max[1] + pad, z: max[2] + pad },
  };
}

export function travelObstacles(model: ModelState, mover: PartInstance, reach: Bounds): RigidContactObstacle[] {
  const out: RigidContactObstacle[] = [];
  collectTravelObstacles(model, mover, [{ reach, obstacles: out }]);
  return out;
}

/** Resolve each part only once, even when many moving copies need a check. */
export function collectTravelObstacles(model: ModelState, mover: PartInstance, queries: readonly TravelQuery[]) {
  for (const part of elementsOfKind(model.elements, "part")) {
    if (!isLiveElement(part) || part.id === mover.id || part.planned !== undefined) continue;
    const type = model.elements[part.typeId];
    if (!isLiveElement(type) || type.kind !== "part_type") {
      for (const q of queries) q.obstacles.push({ id: part.id });
      continue;
    }
    const def = type.definition;
    if (def.model) {
      const resolved = resolvePartModel(def.model, d => resolveDim(def, part.values, d));
      // A mesh file not loaded here still has its box on the type: out of reach it is no obstacle; within reach it is
      // one this check can't resolve (`consider`, never a contact witness).
      const unloadedMesh = !resolved.issues.length && meshFileBodyOf(def) !== null;
      if (!unloadedMesh && (resolved.issues.length || resolved.unloaded?.length || !resolved.featureBounds.length)) {
        for (const q of queries) q.obstacles.push({ id: part.id });
        continue;
      }
    }
    const base = partBaseMm(model, part);
    const copies = travelCopies(model, part);
    const check = (id: string, vertices: Vec3[], exact: boolean) => {
      const bounds = boundsOf(vertices);
      const valid = vertices.every(v => v.every(Number.isFinite));
      const pad = enclosurePad(bounds);
      for (const q of queries) {
        if (valid && !overlaps(bounds, q.reach, pad)) continue;
        q.obstacles.push(valid && exact ? { id, vertices } : { id });
      }
    };
    const consider = (p: ResolvedPrimitive, native: boolean) => {
      const vertices = placedBox(part, base, localBounds([p]));
      const exact = native && p.kind === "box" && p.size.every(v => v > 0);
      check(part.id, vertices, exact);
      // A distant original does not exclude a nearby copy.
      for (const copy of copies) check(copy.id, vertices.map(copy.point), exact);
    };
    // Mounted legacy extrusions can be represented by a box on their side.
    // Such an enclosure is never a contact witness.
    const primitives = placedGeometry(type, part);
    for (const p of primitives) consider(p, !def.model && !part.mount);
    if (part.curbMm) {
      // The drawing kernel builds curbs from the type's unmounted footprint.
      const b = localBounds(resolveGeometry(def, part.values));
      consider({
        kind: "box", center: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2] - part.curbMm / 2],
        size: [b.max[0] - b.min[0], b.max[1] - b.min[1], part.curbMm]
      }, false);
    }
  }
}
