/** @jest-environment node */
import * as THREE from "three";
import { isInstancedMesh, isMesh } from "../src/scene-objects";
import { clearEmitterGroup } from "../src/scene-lighting";

test("traversal keeps the geometry and material types on ordinary and instanced meshes", () => {
  const root = new THREE.Group();
  root.add(new THREE.Mesh(), new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2), new THREE.Line());
  const counts: number[] = [];
  root.traverse(object => {
    if (!isMesh(object)) return;
    // @ts-expect-error A misspelled geometry property must not compile.
    expect(object.geometry.boundingBx).toBeUndefined();
    if (isInstancedMesh(object)) {
      // @ts-expect-error A misspelled material method must not compile.
      expect(object.material.dispos).toBeUndefined();
      counts.push(object.count);
    } else counts.push(1);
  });
  expect(counts).toEqual([1, 2]);
});

test("clearing emitters disposes shared geometry and each material once", () => {
  const root = new THREE.Group();
  const geometry = new THREE.BoxGeometry();
  const first = new THREE.MeshBasicMaterial();
  const second = new THREE.MeshBasicMaterial();
  const disposals = [geometry, first, second].map(resource => jest.spyOn(resource, "dispose"));
  root.add(new THREE.Mesh(geometry, first), new THREE.InstancedMesh(geometry, [first, second], 2));
  clearEmitterGroup(root);
  expect(root.children).toHaveLength(0);
  for (const dispose of disposals) expect(dispose).toHaveBeenCalledTimes(1);
});
