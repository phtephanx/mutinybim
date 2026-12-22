/**
 * Temporary faces where the 3D crop box cuts a closed native body. Work in
 * scene metres on the actual draw buffers, including the transforms of
 * instances and the individual index ranges of merged walls. No changes to
 * the source mesh, authored extents, picking, shadows or GLB export.
 */
import * as THREE from "three";
import { isInstancedMesh, isMesh } from "./scene-objects";
import { MM } from "./coords";
import type { Solid } from "./native-geometry";
import { ensureBoxUVs } from "./procedural-textures";

interface Draw {
  readonly object: THREE.Object3D;
  readonly solids: readonly Solid[];
}

interface Body {
  readonly mesh: THREE.Mesh;
  readonly solid: Solid;
  readonly instance: number;
  readonly first: number;
}

interface Bin {
  readonly bounds: THREE.Box3;
  readonly bodies: Body[];
}

/** One storey-sized bin per centre. Its bounds grow to enclose even long, pitched members. */
function indexDraws(draws: readonly Draw[]): Bin[] {
  const bins = new Map<string, Bin>();
  const corner = new THREE.Vector3();
  for (const { object, solids } of draws) {
    if (!isMesh(object)) continue;
    object.updateWorldMatrix(true, false);
    let offset = 0;
    for (let i = 0; i < solids.length; i++) {
      const solid = solids[i]!;
      const first = offset;
      offset += solid.mesh?.indices.length ?? 0;
      // Only the primitives and prism builder guarantee closed volumes.
      if (solid.shape === "mesh" && !solid.mesh?.prismEnds) continue;
      const [x, y, z] = solid.center;
      const key = `${Math.floor(x / 4)},${Math.floor(y / 4)},${Math.floor(z / 4)}`;
      let bin = bins.get(key);
      if (!bin) {
        bin = { bounds: new THREE.Box3(), bodies: [] };
        bins.set(key, bin);
      }
      const radius = Math.hypot(...solid.size) / 2;
      bin.bounds.expandByPoint(corner.set(x - radius, y - radius, z - radius));
      bin.bounds.expandByPoint(corner.set(x + radius, y + radius, z + radius));
      bin.bodies.push({ mesh: object, solid, instance: i, first });
    }
  }
  return [...bins.values()];
}

interface Edge {
  readonly low: THREE.Vector2;
  readonly high: THREE.Vector2;
}

function xAt({ low, high }: Edge, y: number): number {
  return low.x + (high.x - low.x) * ((y - low.y) / (high.y - low.y));
}

/** Clip a convex strip to one side of a vertical line in the cut plane. */
function clipX(ring: THREE.Vector2[], x: number, keepRight: boolean): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  let a = ring[ring.length - 1]!;
  for (const b of ring) {
    if ((a.x < x) !== (b.x < x)) out.push(a.clone().lerp(b, (x - a.x) / (b.x - a.x)));
    if (keepRight ? b.x >= x : b.x <= x) out.push(b);
    a = b;
  }
  return out;
}

class CutFace {
  private readonly origin: THREE.Vector3;
  private readonly u: THREE.Vector3;
  private readonly v: THREE.Vector3;
  private readonly minX: number;
  private readonly maxX: number;
  private readonly minY: number;
  private readonly maxY: number;
  readonly plane: THREE.Plane;

  constructor(planes: readonly THREE.Plane[], index: number) {
    // Keep the fill just inside the padded GPU plane to avoid clipping it
    // through float round-off. The other four sides bound its rectangle.
    this.plane = planes[index]!.clone();
    this.plane.constant -= 0.25 * MM;
    this.origin = this.plane.coplanarPoint(new THREE.Vector3());
    // Opposite pairs in CROP_FACES order. u × v points out of the box.
    const x = (index + 2) % 6;
    let y = (index + 4) % 6;
    this.u = planes[x]!.normal;
    this.v = new THREE.Vector3().crossVectors(this.u, this.plane.normal);
    if (this.v.dot(planes[y]!.normal) < 0) y ^= 1;
    this.minX = -planes[x]!.constant;
    this.maxX = planes[x ^ 1]!.constant;
    this.minY = -planes[y]!.constant;
    this.maxY = planes[y ^ 1]!.constant;
  }

  /** Intersect the surface triangles of one closed volume with this plane. */
  append(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, start: number, end: number, out: number[]) {
    const indices = geometry.index!;
    const positions = geometry.getAttribute("position");
    const edges: Edge[] = [];
    let hasInterior = false;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const point = new THREE.Vector3();
    const intersection = (p: THREE.Vector3, q: THREE.Vector3, d: number, e: number) => {
      point.lerpVectors(p, q, d / (d - e));
      return new THREE.Vector2(point.dot(this.u), point.dot(this.v));
    };
    for (let i = start; i < end; i += 3) {
      a.fromBufferAttribute(positions, indices.getX(i)).applyMatrix4(matrix);
      b.fromBufferAttribute(positions, indices.getX(i + 1)).applyMatrix4(matrix);
      c.fromBufferAttribute(positions, indices.getX(i + 2)).applyMatrix4(matrix);
      const da = this.plane.distanceToPoint(a), db = this.plane.distanceToPoint(b), dc = this.plane.distanceToPoint(c);
      if (da > 0 || db > 0 || dc > 0) hasInterior = true;
      // Half-open edge test counts a vertex on the plane once.
      const ab = (da < 0) !== (db < 0), bc = (db < 0) !== (dc < 0);
      if (!ab && !bc) continue;
      const p = ab ? intersection(a, b, da, db) : intersection(c, a, dc, da);
      const q = bc ? intersection(b, c, db, dc) : intersection(c, a, dc, da);
      if (Math.abs(p.y - q.y) > 1e-8) edges.push(p.y < q.y ? { low: p, high: q } : { low: q, high: p });
    }
    if (!hasInterior || edges.length < 2) return;

    // Sweep the segments in strips between successive vertices. A closed
    // section alternates solid and empty, including holes and concavities.
    // Keep each prism independent so overlapping solids can't cancel out.
    edges.sort((a, b) => a.low.y - b.low.y);
    const levels = [...new Set(edges.flatMap(e => [e.low.y, e.high.y]))].sort((a, b) => a - b);
    let active: Edge[] = [];
    let next = 0;
    for (let i = 1; i < levels.length; i++) {
      const bottom = Math.max(this.minY, levels[i - 1]!);
      const top = Math.min(this.maxY, levels[i]!);
      if (top - bottom < 1e-8) continue;
      const mid = (bottom + top) / 2;
      while (next < edges.length && edges[next]!.low.y < mid) active.push(edges[next++]!);
      active = active.filter(e => e.high.y > mid).sort((a, b) => xAt(a, mid) - xAt(b, mid));
      if (active.length % 2 !== 0) continue;
      for (let j = 0; j < active.length; j += 2) {
        const left = active[j]!, right = active[j + 1]!;
        const ring = [
          new THREE.Vector2(xAt(left, bottom), bottom), new THREE.Vector2(xAt(right, bottom), bottom),
          new THREE.Vector2(xAt(right, top), top), new THREE.Vector2(xAt(left, top), top),
        ];
        const clipped = clipX(clipX(ring, this.minX, true), this.maxX, false);
        for (let k = 2; k < clipped.length; k++) {
          // A strip ending at a corner can have zero width at one end.
          const a = clipped[0]!, b = clipped[k - 1]!, c = clipped[k]!;
          if ((b.x - a.x) * (c.y - a.y) <= (b.y - a.y) * (c.x - a.x)) continue;
          for (const p of [a, b, c]) {
            point.copy(this.origin).addScaledVector(this.u, p.x).addScaledVector(this.v, p.y);
            out.push(point.x, point.y, point.z);
          }
        }
      }
    }
  }
}

/** Built lazily while cropping. Camera motion never rebuilds geometry. */
export class CropCaps {
  readonly root = new THREE.Group();
  private readonly bins: Bin[];

  constructor(readonly draws: readonly Draw[]) {
    this.root.userData.nonPickable = true;
    this.bins = indexDraws(draws);
  }

  update(planes: readonly THREE.Plane[]) {
    this.clear();
    const buffers = new Map<THREE.Material, number[]>();
    const faces = planes.map((_, i) => new CutFace(planes, i));
    const box = new THREE.Frustum(...planes);
    const bounds = new THREE.Box3();
    const center = new THREE.Vector3(), size = new THREE.Vector3();
    const matrix = new THREE.Matrix4();
    for (const bin of this.bins) {
      if (!box.intersectsBox(bin.bounds) || !faces.some(face => bin.bounds.intersectsPlane(face.plane))) continue;
      for (const { mesh, solid, instance, first } of bin.bodies) {
        const material = mesh.material;
        if (!mesh.visible || Array.isArray(material) || !material.visible || material.transparent || material.opacity < 1) continue;
        if (isInstancedMesh(mesh)) {
          mesh.getMatrixAt(instance, matrix);
          matrix.premultiply(mesh.matrixWorld);
        } else matrix.copy(mesh.matrixWorld);
        if (solid.mesh) {
          // Each prism solid has world-axis bounds, even within a wall batch.
          bounds.setFromCenterAndSize(center.set(...solid.center), size.set(...solid.size));
        } else {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          bounds.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix);
        }
        if (!box.intersectsBox(bounds)) continue;
        for (const face of faces) {
          if (!bounds.intersectsPlane(face.plane)) continue;
          let out = buffers.get(material);
          if (!out) {
            out = [];
            buffers.set(material, out);
          }
          let start = first;
          for (const end of solid.mesh?.prismEnds ?? [mesh.geometry.index!.count]) {
            face.append(mesh.geometry, matrix, start, first + end, out);
            start = first + end;
          }
        }
      }
    }
    for (const [material, positions] of buffers) {
      if (!positions.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geometry.computeVertexNormals();
      ensureBoxUVs(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      this.root.add(mesh);
    }
  }

  private clear() {
    for (const child of this.root.children) if (isMesh(child)) child.geometry.dispose();
    this.root.clear();
  }

  dispose() {
    this.clear();
    this.root.removeFromParent();
  }
}
