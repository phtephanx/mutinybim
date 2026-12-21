// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { outlineProblem, selfIntersects, type Vec2 } from "../src";

function allPairsCross(outline: readonly Vec2[]): boolean {
  const count = outline.length;
  const orientation = (a: Vec2, b: Vec2, p: Vec2) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  for (let i = 0; i < count; i++) {
    const a = outline[i]!, b = outline[(i + 1) % count]!;
    for (let j = i + 2; j < count; j++) {
      if (i === 0 && j === count - 1) continue;
      const c = outline[j]!, d = outline[(j + 1) % count]!;
      if (orientation(a, b, c) * orientation(a, b, d) < 0 && orientation(c, d, a) * orientation(c, d, b) < 0) return true;
    }
  }
  return false;
}

/** Add dense collinear edges with integer coordinates; keep mid-edge intersections off the added vertices. */
function subdivide(corners: readonly (readonly [number, number])[]): Vec2[] {
  const parts = 11;
  return corners.flatMap(([x, y], i) => {
    const [nextX, nextY] = corners[(i + 1) % corners.length]!;
    return Array.from({ length: parts }, (_, j) => ({ x: x * parts + (nextX - x) * j, y: y * parts + (nextY - y) * j }));
  });
}

const concave = Array.from({ length: 240 }, (_, i) => {
  const angle = 2 * Math.PI * i / 240;
  const radius = i % 2 ? 2000 : 3000;
  return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
});

it.each([
  { name: "concave", outline: concave, crosses: false },
  { name: "bow tie", outline: subdivide([[0, 0], [10, 10], [0, 10], [10, 0]]), crosses: true },
  { name: "collinear overlap", outline: subdivide([[0, 0], [10, 0], [10, 10], [0, 10], [4, 10], [0, 10]]), crosses: false },
  { name: "non-adjacent endpoint contact", outline: subdivide([[0, 0], [12, 0], [12, 12], [8, 12], [6, 0], [4, 12], [0, 12]]), crosses: false },
])("matches the all-pairs check for a large $name outline", ({ outline, crosses }) => {
  const transposed = outline.map(({ x, y }) => ({ x: y, y: -x }));
  for (const ring of [outline, transposed]) {
    for (const start of [0, 1, Math.floor(ring.length / 2), ring.length - 1]) {
      const shifted = [...ring.slice(start), ...ring.slice(0, start)];
      for (const ordered of [shifted, [...shifted].reverse()]) {
        const expected = allPairsCross(ordered);
        expect(expected).toBe(crosses);
        expect(selfIntersects(ordered)).toBe(expected);
      }
    }
  }
});

it.each([8, 32, 33])("accepts %i corners with nearly collinear edges whose bounds are apart", (count) => {
  // The edges b→a and d→c lie on almost one line and end a hair apart on either side of x = 0, so they cannot cross.
  const a = { x: -2040.3539568651468, y: -3100.6469735820724 };
  const b = { x: 0, y: -2.767785051837563e-12 };
  const c = { x: 1e-13, y: -2.6920504635199895e-12 };
  const d = { x: 8315.240525640547, y: 12636.349337174543 };
  const outline: Vec2[] = [
    b, a, { x: a.x, y: -20000 },
    ...Array.from({ length: count - 8 }, (_, i) => ({ x: i * 100, y: -20000 })),
    { x: d.x, y: -20000 }, d, c,
    { x: d.x, y: 20000 }, { x: a.x, y: 20000 },
  ];
  expect(outline).toHaveLength(count);
  expect(Math.max(a.x, b.x)).toBeLessThan(Math.min(c.x, d.x));
  // Rounding in the orientation test alone reports that pair as crossing.
  expect(allPairsCross(outline)).toBe(true);
  expect(outlineProblem(outline)).toBeNull();

  const transposed = outline.map(({ x, y }) => ({ x: y, y: -x }));
  for (const ring of [outline, transposed]) {
    for (const start of [0, 1, Math.floor(ring.length / 2), ring.length - 1]) {
      const shifted = [...ring.slice(start), ...ring.slice(0, start)];
      for (const ordered of [shifted, [...shifted].reverse()]) expect(selfIntersects(ordered)).toBe(false);
    }
  }
});

it("still rejects a small bow tie with a strict crossing", () => {
  const outline = [{ x: 0, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }, { x: 1000, y: 0 }];
  expect(selfIntersects(outline)).toBe(true);
  expect(outlineProblem(outline)).toMatch(/crosses itself/);
});

it("rejects a false crossing when only one axis separates the edges", () => {
  // The first and fifth edges overlap in y but have a gap of 1e-13 mm in x.
  const outline = [
    { x: -806, y: -1225.1200000000001 }, { x: 0, y: 0 },
    { x: 0, y: -2000 }, { x: 703, y: -2000 },
    { x: 703, y: 1068.56 }, { x: 1e-13, y: -1e-14 },
    { x: 1e-13, y: 2000 }, { x: -806, y: 2000 },
  ];
  const rotated = outline.map(({ x, y }) => ({ x: y, y: -x }));
  for (const ring of [outline, rotated]) {
    expect(allPairsCross(ring)).toBe(true);
    expect(selfIntersects(ring)).toBe(false);
  }
});
