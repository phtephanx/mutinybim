import * as THREE from "three";

// Three generic constructors narrow to untyped materials and buffers with a
// bare instanceof check. Keep the library's default types at traversal boundaries.
export function isMesh(object: THREE.Object3D): object is THREE.Mesh {
  return object instanceof THREE.Mesh;
}

export function isInstancedMesh(object: THREE.Object3D): object is THREE.InstancedMesh {
  return object instanceof THREE.InstancedMesh;
}

export function isLineSegments(object: THREE.Object3D): object is THREE.LineSegments {
  return object instanceof THREE.LineSegments;
}

export function isLine(object: THREE.Object3D): object is THREE.Line {
  return object instanceof THREE.Line;
}

export function isLineLoop(object: THREE.Object3D): object is THREE.LineLoop {
  return object instanceof THREE.LineLoop;
}

export function isPoints(object: THREE.Object3D): object is THREE.Points {
  return object instanceof THREE.Points;
}

export function isMaterial(object: unknown): object is THREE.Material {
  return object instanceof THREE.Material;
}

export function isTexture(object: unknown): object is THREE.Texture {
  return object instanceof THREE.Texture;
}
