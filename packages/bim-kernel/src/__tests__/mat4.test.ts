/** @jest-environment node */
// @mutinybim-bare-kernel: compare pure matrix helpers without installing trade packs.
import {
  applyMat4 as geometryApplyMat4,
  IDENTITY_MAT4 as geometryIdentity,
  meshBounds as geometryMeshBounds,
  mulMat4 as geometryMulMat4,
  type Mat4Tuple,
  type Vec3Tuple,
} from "../../../bim-geometry/src/program";
import { applyMat4, IDENTITY_MAT4, meshBounds, mulMat4 } from "../part-model/mat4";

const matrices: ReadonlyArray<readonly [string, Mat4Tuple]> = [
  ["identity", geometryIdentity],
  ["translation", [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 12.5, -7, 3, 1]],
  ["rotation", [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]],
  ["reflection and scale", [-2, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 3, 0, 4, 0, -9, 1]],
];

it("matches the geometry identity matrix", () => {
  expect(IDENTITY_MAT4).toStrictEqual(geometryIdentity);
});

it.each(matrices)("applies the %s matrix like geometry", (_name, matrix) => {
  const points: readonly Vec3Tuple[] = [[0, 0, 0], [-2.5, 3, -5.75], [1, -4, 6]];
  for (const point of points) {
    expect(applyMat4(matrix, point)).toStrictEqual(geometryApplyMat4(matrix, point));
  }
});

it.each(matrices)("multiplies the %s matrix like geometry", (_name, left) => {
  for (const [, right] of matrices) {
    expect(mulMat4(left, right)).toStrictEqual(geometryMulMat4(left, right));
  }
});

it.each([
  ["no vertices", []],
  ["one vertex", [3, -4, 0.5]],
  ["mixed vertices", [2.25, -1, 11, -6, 3, 4, 4, -9, -2.5]],
  ["incomplete last vertex", [-2, 8, -7, 9, 4]],
] as const)("computes bounds like geometry for %s", (_name, coordinates) => {
  const positions = new Float32Array(coordinates);
  expect(meshBounds(positions)).toStrictEqual(geometryMeshBounds(positions));
});
