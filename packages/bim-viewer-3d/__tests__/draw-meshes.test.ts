/** @jest-environment node */
import * as THREE from "three";
import { DrawMeshes } from "../src/draw-meshes";

it("requires exact triangle and texture data even when vertex keys match", () => {
  const draw = new DrawMeshes();
  const build = jest.fn(() => new THREE.BufferGeometry());
  // Subarrays with identical content but different offsets are equivalent.
  const positions = new Float32Array([99, 0, 0, 0, 1, 0, 0, 0, 1, 0]).subarray(1);
  const indices = new Uint32Array([0, 1, 2]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
  const first = draw.body({ positions, indices, uvs }, build);
  expect(draw.body({ positions: positions.slice(), indices: indices.slice(), uvs: uvs.slice() }, build)).toBe(first);
  expect(build).toHaveBeenCalledTimes(1);
  expect(draw.body({ positions, indices: new Uint32Array([0, 2, 1]), uvs }, build)).not.toBe(first);
  const noUV = draw.body({ positions, indices }, build);
  const textured = draw.body({ positions, indices, uvs }, build);
  expect(textured).not.toBe(noUV);
  expect(draw.body({ positions, indices, uvs: uvs.map(value => 1 - value) }, build)).not.toBe(textured);
});
