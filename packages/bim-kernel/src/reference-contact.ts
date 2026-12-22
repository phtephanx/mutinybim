// SPDX-License-Identifier: Apache-2.0
import { isReadonlyArray } from "./is-readonly-array";
import { clipPolygon3, side } from "./polygon-clip3";
import type { Aabb3, KeepPlane, Point3 } from "./view3d";

export const MAX_REFERENCE_TRIANGLES = 1024;
const AXES = ["x", "y", "z"] as const;
const valid = (p: Point3) => AXES.every(axis => Number.isFinite(p?.[axis]) && Math.abs(p[axis]) <= 2_000_000);

export interface ReferenceContact {
  readonly triangleIndex: number;
  readonly kind: "interior" | "boundary";
  readonly pointMm: Point3;
}

function twiceArea(a: Point3, b: Point3, c: Point3): number {
  const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
  return Math.hypot(u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x);
}

/** An individual measured face must have a finite non-zero area. */
export function isReferenceTriangle(tri: readonly Point3[]): boolean {
  return isReadonlyArray(tri) && tri.length === 3 && valid(tri[0]!) && valid(tri[1]!) && valid(tri[2]!) &&
    twiceArea(tri[0]!, tri[1]!, tri[2]!) > 0;
}

/** Contacts with supplied triangles only. No back faces, volume, thickness or allowance. */
export function referenceSurfaceContacts(
  { min, max }: Aabb3, triangles: readonly (readonly Point3[])[],
): { readonly checked: number; readonly contacts: readonly ReferenceContact[] } {
  if (!valid(min) || !valid(max) || AXES.some(axis => min[axis] >= max[axis])) {
    throw new Error("Give a 3D box with min below max on all axes and coordinates within ±2 km.");
  }
  if (!isReadonlyArray(triangles) || !triangles.length || triangles.length > MAX_REFERENCE_TRIANGLES) {
    throw new Error(`Give 1 to ${MAX_REFERENCE_TRIANGLES} triangles at a time.`);
  }
  // Use the bounds directly so even the faces of narrow boxes keep their input coordinates.
  const planes: KeepPlane[] = AXES.flatMap(axis => [
    { normal: { x: 0, y: 0, z: 0, [axis]: 1 }, constant: -min[axis] },
    { normal: { x: 0, y: 0, z: 0, [axis]: -1 }, constant: max[axis] },
  ]);
  const contacts: ReferenceContact[] = [];
  for (let i = 0; i < triangles.length; i++) {
    const tri = triangles[i];
    if (!tri || !isReferenceTriangle(tri)) {
      throw new Error(`Give three noncollinear points within ±2 km for triangle ${i}.`);
    }
    const contact = clippedFaceContact(tri, planes);
    if (contact) contacts.push({ triangleIndex: i, ...contact });
  }
  return { checked: triangles.length, contacts };
}

/** Witness on a face clipped to a convex region in host mm. Unit inward
 * normals keep the boundary test independent of the region's orientation. */
export function clippedFaceContact(tri: readonly Point3[], planes: readonly KeepPlane[]): Omit<ReferenceContact, "triangleIndex"> | null {
  if (!isReferenceTriangle(tri)) return null;
  const polygon = clipPolygon3(tri, planes, 0);
  if (!polygon.length) return null;
  // A convex clipped triangle's vertex average is interior unless the entire
  // result is on a boundary. Allow for roundoff at model coordinates only.
  const mean = (axis: keyof Point3) => polygon.reduce((s, p) => s + p[axis], 0) / polygon.length;
  const pointMm = { x: mean("x"), y: mean("y"), z: mean("z") };
  const boundary = planes.some(pl => side(pl, pointMm) <= 1e-8);
  return { kind: boundary ? "boundary" : "interior", pointMm };
}
