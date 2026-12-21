// SPDX-License-Identifier: Apache-2.0
import { boxConvex, p3 } from "../src/geometry/convex";
import { linkedFaceCrossing } from "../src/geometry/linked-faces";

// Closed 100 mm cube. The top and bottom have two triangles each.
const box = { min: p3(0, 0, 0), max: p3(100, 100, 100) };
const vertices = [0, 100].flatMap(z => [[0,0,z], [100,0,z], [100,100,z], [0,100,z]]);
const faces = [[0,1,2,3], [4,5,6,7], [0,1,5,4], [1,2,6,5], [2,3,7,6], [3,0,4,7]]
  .flatMap(([a,b,c,d]) => [a,b,c, a,c,d].flatMap(i => vertices[i!]!));
const run = (z0: number, z1: number) => [boxConvex({ min: p3(20, 20, z0), max: p3(80, 80, z1) })];

test("a through run gets a witness on the actual face, never the volume centre", () => {
  const contact = linkedFaceCrossing(run(-10, 110), box, faces, 1);
  expect(contact?.z).toBe(0);
  expect(contact?.x).toBeGreaterThan(20);
  expect(contact?.x).toBeLessThan(80);
});

test("containment requires bounds review and a run that only touches the surface does not cross", () => {
  expect(linkedFaceCrossing(run(20, 80), box, faces, 1)).toBeUndefined();
  expect(linkedFaceCrossing(run(-20, 0), box, faces, 1)).toBeNull();
  expect(linkedFaceCrossing(run(-20, 1), box, faces, 1)).toBeNull();
});

test("missing, partial, nonfinite and degenerate faces preserve bounds review even after a valid crossing", () => {
  for (const xyz of [[], faces.slice(0, -1), [...faces, ...Array(9).fill(0)],
    [...faces, 0,0,0, 1,1,1, 2,2,2], [...faces, 0,0,0, 1,0,0, 0,Infinity,0], [...faces, 0,0,0, 1,0,0, 0,NaN,0]]) {
    expect(linkedFaceCrossing(run(-10, 110), box, xyz, 1)).toBeUndefined();
  }
});
