// SPDX-License-Identifier: Apache-2.0
import { clippedFaceContact, isReferenceTriangle } from "@permitzip/bim-kernel";
import { aabbOfPoints, p3, triangleNormal, type Aabb, type Convex, type P3 } from "./convex";

const dot = (p: P3, n: P3) => p.x * n.x + p.y * n.y + p.z * n.z;

// Slices supply immutable occurrence arrays. Validate the whole occurrence
// once, including triangles outside this particular candidate run.
const usable = new WeakMap<readonly number[], boolean>();
function validFaces(xyz: readonly number[]): boolean {
  const known = usable.get(xyz);
  if (known !== undefined) return known;
  const point = (i: number) => p3(xyz[i]!, xyz[i + 1]!, xyz[i + 2]!);
  for (let i = 0; i < xyz.length; i += 9) {
    if (!isReferenceTriangle([point(i), point(i + 3), point(i + 6)])) {
      usable.set(xyz, false);
      return false;
    }
  }
  usable.set(xyz, true);
  return true;
}

/** A point on a crossing, null for a miss, undefined if the bounds review
 * must stand. An entire run inside the bounds could lie inside material
 * without crossing a face. Never call that clear on surface evidence alone. */
export function linkedFaceCrossing(pieces: readonly Convex[], box: Aabb, xyz: readonly number[], tolerance: number): P3 | null | undefined {
  if (!pieces.length || !xyz.length || xyz.length % 9 || !validFaces(xyz)) return undefined;
  let enclosed = false;
  for (const piece of pieces) {
    const { min, max } = aabbOfPoints(piece.points);
    if (min.x >= box.min.x && min.y >= box.min.y && min.z >= box.min.z &&
        max.x <= box.max.x && max.y <= box.max.y && max.z <= box.max.z) enclosed = true;
    const ranges = piece.normals.map(n => {
      const values = piece.points.map(p => dot(p, n));
      return { n, lo: Math.min(...values) + tolerance, hi: Math.max(...values) - tolerance };
    });
    if (ranges.length < 3 || ranges.some(({ lo, hi }) => lo >= hi)) return undefined;
    const planes = ranges.flatMap(({ n, lo, hi }) => [
      { normal: n, constant: -lo }, { normal: p3(-n.x, -n.y, -n.z), constant: hi },
    ]);
    for (let i = 0; i < xyz.length; i += 9) {
      const x = xyz[i]!, y = xyz[i + 1]!, z = xyz[i + 2]!;
      const bx = xyz[i + 3]!, by = xyz[i + 4]!, bz = xyz[i + 5]!;
      const cx = xyz[i + 6]!, cy = xyz[i + 7]!, cz = xyz[i + 8]!;
      if (Math.max(x, bx, cx) <= min.x || Math.min(x, bx, cx) >= max.x ||
          Math.max(y, by, cy) <= min.y || Math.min(y, by, cy) >= max.y ||
          Math.max(z, bz, cz) <= min.z || Math.min(z, bz, cz) >= max.z) continue;
      const contact = clippedFaceContact([p3(x, y, z), p3(bx, by, bz), p3(cx, cy, cz)], planes);
      if (contact?.kind === "interior") return contact.pointMm;
    }
  }
  return enclosed ? undefined : null;
}

// Only suppress a clearance review when the occurrence is a closed shell.
// An open subset of valid triangles can miss the zone. Require one reverse
// edge per edge, without snapping cracks shut, and the exact indexed bounds.
// Cache by the immutable occurrence so many zones can share the same roof.
const closedBounds = new WeakMap<readonly number[], Aabb | null>();
function shellBounds(xyz: readonly number[]): Aabb | null {
  const edges = new Map<string, P3>();
  const points: P3[] = [];
  const point = (i: number) => p3(xyz[i]!, xyz[i + 1]!, xyz[i + 2]!);
  const vertex = (p: P3) => `${p.x},${p.y},${p.z}`;
  for (let i = 0; i < xyz.length; i += 9) {
    const a = point(i), b = point(i + 3), c = point(i + 6);
    const normal = triangleNormal(a, b, c);
    if (!normal) return null;
    for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
      const edge = `${vertex(from)}|${vertex(to)}`;
      if (edges.has(edge)) return null;
      edges.set(edge, normal);
    }
    points.push(a, b, c);
  }
  for (const [edge, normal] of edges) {
    const [a, b] = edge.split("|");
    const adjacent = edges.get(`${b}|${a}`);
    // Reversed copies and double-sided sheets also pair every edge.
    // Faces folded flat onto one another give no evidence of a solid.
    if (!adjacent || dot(normal, adjacent) <= -1 + 1e-9) return null;
  }
  return aabbOfPoints(points);
}

/** The zone is already inset by the clearance tolerance. A face crossing,
 * possible containment, or incomplete evidence leaves the review in place. */
export function linkedClearanceMiss(zone: Convex, box: Aabb, xyz: readonly number[]): boolean {
  if (linkedFaceCrossing([zone], box, xyz, 0) !== null) return false;
  let bounds = closedBounds.get(xyz);
  if (bounds === undefined) {
    bounds = shellBounds(xyz);
    closedBounds.set(xyz, bounds);
  }
  return bounds !== null && (["x", "y", "z"] as const).every(axis =>
    bounds.min[axis] === box.min[axis] && bounds.max[axis] === box.max[axis]);
}

/** Highest face at the placement point in world mm. Same projected triangle
 * test as linked point samples. Never assume a height for a vertical face,
 * an invalid occurrence, or a point outside the measured surface. */
export function linkedTopAt(xyz: readonly number[], x: number, y: number): number | undefined {
  if (!xyz.length || xyz.length % 9 || !validFaces(xyz)) return undefined;
  let top: number | undefined;
  for (let i = 0; i < xyz.length; i += 9) {
    const ax = xyz[i]!, ay = xyz[i + 1]!, az = xyz[i + 2]!;
    const bx = xyz[i + 3]! - ax, by = xyz[i + 4]! - ay;
    const cx = xyz[i + 6]! - ax, cy = xyz[i + 7]! - ay;
    const det = bx * cy - cx * by;
    if (Math.abs(det) < 1e-9) continue;
    const u = ((x - ax) * cy - (y - ay) * cx) / det;
    const v = (bx * (y - ay) - by * (x - ax)) / det;
    if (!(u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9)) continue;
    const z = az + u * (xyz[i + 5]! - az) + v * (xyz[i + 8]! - az);
    if (top === undefined || z > top) top = z;
  }
  return top;
}
