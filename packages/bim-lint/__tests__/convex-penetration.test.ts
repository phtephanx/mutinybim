/** @jest-environment node */
import { boxConvex, p3, penetration } from "../src/geometry/convex";

test("a thin plate projecting into a partition must move to the nearest separating face", () => {
  const wall = boxConvex({ min: p3(0, 0, 0), max: p3(3000, 100, 3000) });
  const plate = (shift: number) =>
    boxConvex({ min: p3(500, 60 + shift, 2200), max: p3(900, 460 + shift, 2206) });
  // The wall contains the plate's 6 mm vertical projection. Moving up by
  // 6 mm cannot clear it. A 40 mm move in +y does, and 39 mm still overlaps.
  expect(penetration(wall, plate(0), "separation")).toBe(40);
  expect(penetration(plate(0), wall, "separation")).toBe(40);
  expect(penetration(wall, plate(39), "separation")).toBe(1);
  expect(penetration(wall, plate(40), "separation")).toBe(0);
  expect(penetration(wall, plate(41), "separation")).toBeLessThan(0);
  expect(penetration(wall, plate(0))).toBe(6);
});

test("aligned boxes skip the length calculation for parallel edges", () => {
  const a = boxConvex({ min: p3(0, 0, 0), max: p3(10, 10, 10) });
  const b = boxConvex({ min: p3(8, 3, 4), max: p3(18, 13, 14) });
  const lengths = jest.spyOn(Math, "hypot");
  try {
    const depth = penetration(a, b);
    const calls = lengths.mock.calls.length;
    expect(depth).toBe(2);
    // Of the nine edge pairs, only six have a nonzero cross product.
    expect(calls).toBeLessThanOrEqual(6);
  } finally {
    lengths.mockRestore();
  }
});

test.each([1, -1])("parallel edge pairs with direction %i leave face overlap unchanged", (sign) => {
  const a = boxConvex({ min: p3(0, 0, 0), max: p3(10, 10, 10) });
  const b = boxConvex({ min: p3(8, 3, 4), max: p3(18, 13, 14) });
  const edges = b.edges.map(e => p3(sign * e.x, sign * e.y, sign * e.z));
  expect(penetration(a, { ...b, edges })).toBe(2);
});

test.each([1, -1])("a nearly parallel edge still supplies a separating axis (%i)", (sign) => {
  // Isolate the edge test. The two segments project onto z = 0 and z = 3.
  const a = { points: [p3(0, 0, 0), p3(1, 0, 0)], normals: [], edges: [p3(1, 0, 0)] };
  const tilt = 1e-8;
  const b = { points: [p3(0, 0, 3), p3(sign, tilt, 3)], normals: [], edges: [p3(sign, tilt, 0)] };
  expect(penetration(a, b)).toBeCloseTo(-3, 12);
  expect(penetration(b, a)).toBeCloseTo(-3, 12);
});
