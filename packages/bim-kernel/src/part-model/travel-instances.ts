import { virtualCopyId } from "../organization/typical-copies";
import { copyPoint, copyVector, isMirroredCopy, MAX_TYPICAL_COPIES, typicalOf } from "../organization/typicals";
import type { Vec3 } from "../parts";
import type { ModelState, PartInstance } from "../types";
import type { RigidContactMotion, RigidContactObstacle } from "./rigid-contact";

export type TravelBounds = { min: Vec3; max: Vec3 };
export interface TravelQuery {
  readonly reach: TravelBounds;
  readonly obstacles: RigidContactObstacle[];
}

export function enclosurePad(bounds: TravelBounds) {
  return 0.001 + 2 ** -22 * Math.max(...bounds.min.map(Math.abs), ...bounds.max.map(Math.abs));
}

export function overlaps(a: TravelBounds, b: TravelBounds, pad: number) {
  return !([0, 1, 2] as const).some(i => a.max[i] + pad < b.min[i] || a.min[i] - pad > b.max[i]);
}

interface TravelCopy {
  readonly id: string;
  readonly point: (p: Vec3) => Vec3;
  readonly motion: (motion: RigidContactMotion) => RigidContactMotion;
}

/** Reuse plan placements on actual world vertices. Mirroring a part's angle alone
 * would lose handedness and the displacement of an off-centre solid. */
export function travelCopies(model: ModelState, part: PartInstance): TravelCopy[] {
  const group = typicalOf(model.elements, part);
  if (!group) return [];
  const { spec, groupId } = group;
  const invalid = () => new Error("Invalid typical placement in " + groupId);
  const copies = spec.copies;
  if (!Array.isArray(spec.copies) || spec.copies.length >= MAX_TYPICAL_COPIES ||
      !Number.isFinite(spec.basePoint.x) || !Number.isFinite(spec.basePoint.y)) throw invalid();
  const marks = new Set([spec.mark]);
  const result: TravelCopy[] = [];
  for (const copy of copies) {
    const { mark, mirror, rotationDeg, offset } = copy;
    if (!mark.trim() || marks.has(mark) || !Number.isFinite(offset.x) || !Number.isFinite(offset.y) ||
        !Number.isFinite(rotationDeg) || Math.abs(rotationDeg) > 360 ||
        (mirror !== undefined && mirror.axis !== "x" && mirror.axis !== "y")) throw invalid();
    marks.add(mark);
    const point = ([x, y, z]: Vec3): Vec3 => {
      const v = copyPoint(spec, copy, { x, y });
      return [v.x, v.y, z];
    };
    const vector = ([x, y, z]: Vec3): Vec3 => {
      const v = copyVector(copy, { x, y });
      return [v.x, v.y, z];
    };
    result.push({
      id: virtualCopyId(groupId, { mark, copy }, part.id), point,
      motion: m => m.kind === "slide" ? { kind: "slide", delta: vector(m.delta) }
        : { kind: "hinge", origin: point(m.origin), axis: vector(m.axis),
          // Reflection reverses the sense of the turn around the transformed axis.
          angleDeg: isMirroredCopy(copy) ? -m.angleDeg : m.angleDeg },
    });
  }
  return result;
}
