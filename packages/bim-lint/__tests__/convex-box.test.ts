/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
import { boxConvex, p3, prismConvex } from "../src/geometry/convex";

test("an ordinary box normalizes only distinct face and edge directions", () => {
  const lengths = jest.spyOn(Math, "hypot");
  try {
    const box = boxConvex({ min: p3(0, 0, 0), max: p3(400, 100, 100) });
    const calls = lengths.mock.calls.length;
    expect(box.normals).toHaveLength(3);
    expect(box.edges).toHaveLength(3);
    expect(calls).toBeLessThanOrEqual(6);
  } finally {
    lengths.mockRestore();
  }
});

test.each([
  [0, 0, 0, 400, 100, 100],
  [-0, -0, -0, 1.1, 2.3, 3.7],
  [10_000_000, -10_000_000, -3, 10_000_000.02, -9_999_999.7, 0],
  [0, 0, 0, 1e-8, 1e-8, 20],
  [0, 0, 0, 0, 7, 2],
  [2, 3, 4, 1, 0, -1],
  [0, 0, 0, 1e160, 1e160, 1],
])("box at (%p, %p, %p) ending at (%p, %p, %p) preserves loft order and directions", (x, y, z, a, b, c) => {
  const box = boxConvex({ min: p3(x, y, z), max: p3(a, b, c) });
  const outline = [{ x, y }, { x: a, y }, { x: a, y: b }, { x, y: b }];
  expect(box).toStrictEqual(prismConvex(outline, z, c));
});
