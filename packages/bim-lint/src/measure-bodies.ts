import { isPartModel3, type ModelState } from "@permitzip/bim-kernel";
import { measurePair, type PairMeasure } from "./geometry/convex";
import type { BodyRecord } from "./index-state";
import { usesMeshHulls } from "./shapes";

export function boxGap(a: BodyRecord["box"], b: BodyRecord["box"]): number {
  const dx = Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x);
  const dy = Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y);
  const dz = Math.max(0, a.min.z - b.max.z, b.min.z - a.max.z);
  return Math.hypot(dx, dy, dz);
}

/** Native primitives and fixed extrusion assemblies include the placed
 * intake accessories in their bounds, so those bounds can prove separation.
 * A cut can take material away but cannot add to those bounds. */
function hasExtrusionBounds(model: ModelState, body: BodyRecord): boolean {
  const part = body.elementId && model.elements[body.elementId];
  if (!part || part.kind !== "part") return false;
  const type = model.elements[part.typeId];
  if (type?.kind !== "part_type") return false;
  const shape = type.definition.model;
  return !shape || (!isPartModel3(shape) &&
    shape.features.every(f => f.kind === "extrude" || f.kind === "mirror" || f.kind === "pattern"));
}

/** The clash rules and direct inspection must use the same separation proof. */
export function measureBodyPair(model: ModelState, body: BodyRecord, other: BodyRecord, far: number): PairMeasure {
  const a = body.pieces();
  const b = other.pieces();
  // A thin face on a placed part can project deeply into a wall. Judge
  // the wall tolerance by the move needed to clear it. Preserve material
  // intersection thickness for other pairs, including pipes through plugs.
  const first = body.elementId && model.elements[body.elementId]?.kind;
  const second = other.elementId && model.elements[other.elementId]?.kind;
  const partWall = (first === "part" && second === "wall") || (first === "wall" && second === "part");
  const result = measurePair(a, b, far, partWall ? "separation" : "intersection");
  // Hull vertices are Float32. Rounding out past a flat bearing face can
  // turn contact into a hard clash. A separating plane in the original
  // double-precision bounds proves there's no penetration. Keep the gap
  // conservative so the clearance rule still reviews close pairs.
  if (result.kind === "overlap" && (usesMeshHulls(a) || usesMeshHulls(b))) {
    const x = body.box, y = other.box;
    if ((x.max.x <= y.min.x || y.max.x <= x.min.x || x.max.y <= y.min.y || y.max.y <= x.min.y ||
         x.max.z <= y.min.z || y.max.z <= x.min.z) && hasExtrusionBounds(model, body) && hasExtrusionBounds(model, other)) {
      return { kind: "gap", gapMm: boxGap(x, y) };
    }
  }
  return result;
}
