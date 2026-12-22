import { partBaseMm } from "../spatial";
import { localBounds, partToWorld, resolveDim, resolveGeometry, type ResolvedPrimitive, type Vec3 } from "../parts";
import { placedGeometry } from "../part-placed";
import type { ModelState, PartInstance } from "../types";
import { elementsOfKind, isLiveElement } from "../store";
import { resolvePartModel } from "./resolve";
import { boundsOf } from "./resolve-common";
import { meshFileBodyOf } from "./mesh-file";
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
