import { partBaseMm } from "../spatial";
import { localBounds, partToWorld, resolveDim, resolveGeometry, type ResolvedPrimitive, type Vec3 } from "../parts";
import { placedGeometry } from "../part-placed";
import type { ModelState, PartInstance } from "../types";
import { elementsOfKind } from "../store";
import { resolvePartModel } from "./resolve";
import { boundsOf } from "./resolve-common";
import { meshFileBodyOf } from "./mesh-file";
import type { RigidContactObstacle } from "./rigid-contact";

type Bounds = { min: Vec3; max: Vec3 };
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
  for (const part of elementsOfKind(model.elements, "part")) {
    if (part.id === mover.id || part.planned !== undefined) continue;
    const type = model.elements[part.typeId];
    if (type?.kind !== "part_type") {
      out.push({ id: part.id });
      continue;
    }
    const def = type.definition;
    if (def.model) {
      const resolved = resolvePartModel(def.model, d => resolveDim(def, part.values, d));
      // A mesh file not loaded here still has its box on the type: out of reach it is no obstacle; within reach it is
      // one this check can't resolve (`consider`, never a contact witness).
      const unloadedMesh = !resolved.issues.length && meshFileBodyOf(def) !== null;
      if (!unloadedMesh && (resolved.issues.length || resolved.unloaded?.length || !resolved.featureBounds.length)) {
        out.push({ id: part.id });
        continue;
      }
    }
    const base = partBaseMm(model, part);
    const consider = (p: ResolvedPrimitive, exact: boolean) => {
      const vertices = placedBox(part, base, localBounds([p]));
      const bounds = boundsOf(vertices);
      const valid = vertices.every(v => v.every(Number.isFinite));
      // Include numeric storage error in broad-phase rejection.
      const pad = 0.001 + 2 ** -22 * Math.max(...bounds.min.map(Math.abs), ...bounds.max.map(Math.abs));
      if (valid && [0, 1, 2].some(k => bounds.max[k]! + pad < reach.min[k]! || bounds.min[k]! - pad > reach.max[k]!)) return;
      out.push(valid && exact && p.kind === "box" && p.size.every(v => v > 0) ? { id: part.id, vertices } : { id: part.id });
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
  return out;
}
