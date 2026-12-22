import type { BufferGeometry } from "three";
import type { Solid } from "./native-geometry";
import { cleanEdgesGeometry } from "./procedural-textures";

type Mesh = NonNullable<Solid["mesh"]>;

function same(a?: Float32Array | Uint32Array, b?: Float32Array | Uint32Array): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/**
 * Reuse local vertex buffers and feature edges only within one authored draw.
 * Each placement still owns its scene objects, transforms, visibility, material
 * and pick id. No cached model or GPU resources survive the draw's disposal.
 */
export class DrawMeshes {
  private readonly bodies = new Map<number, { mesh: Mesh; body: BufferGeometry }>();
  private readonly edges = new Map<BufferGeometry, BufferGeometry>();

  body(mesh: Mesh, build: () => BufferGeometry): BufferGeometry {
    // One candidate per bucket bounds lookup even when many variants collide.
    // A hash hit alone must never cause one part to draw another part's shape.
    const { positions, indices, uvs } = mesh;
    const words = new Uint32Array(positions.buffer, positions.byteOffset, positions.length);
    let key = indices.length;
    for (const word of words) key = Math.imul(key ^ word, 16777619);
    const prior = this.bodies.get(key);
    if (prior && same(positions, prior.mesh.positions) && same(indices, prior.mesh.indices) && same(uvs, prior.mesh.uvs)) return prior.body;
    const body = build();
    this.bodies.set(key, { mesh, body });
    return body;
  }

  outline(body: BufferGeometry): BufferGeometry {
    const prior = this.edges.get(body);
    if (prior) return prior;
    const edge = cleanEdgesGeometry(body, 30);
    this.edges.set(body, edge);
    return edge;
  }
}
