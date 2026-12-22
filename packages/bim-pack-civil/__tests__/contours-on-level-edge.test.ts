/** @jest-environment node */
import { qty } from "@permitzip/bim-units";
import { extractGradingContourChains, type GradingSurface } from "../src";

const FT = 304.8;
type P = readonly [x: number, y: number, z: number];
function surface(points: readonly P[], faces: readonly P[]): GradingSurface {
  return {
    id: "gs-t", name: "t", role: "existing", linearUnit: "ft", sourceLinearUnit: "ft",
    points: points.map(([x, y, z], i) => ({ id: `p${i}`, easting: qty("length", x, "ft"), northing: qty("length", y, "ft"), elevation: qty("length", z, "ft") })),
    faces: faces.map(([a, b, c]) => ({ a, b, c })),
  };
}
/** Feet of contour at one level, west of x = 50 ft. A far triangle keeps the level off the surface's own minimum and maximum. */
function feet(near: readonly P[], faces: readonly P[], level: number): number {
  const n = near.length;
  const s = surface([...near, [100, 0, 56], [110, 0, 56], [105, 5, 58]], [...faces, [n, n + 1, n + 2]]);
  let sum = 0;
  for (const c of extractGradingContourChains(s, { minorIntervalMm: 0.2 * FT, units: "imperial", smoothPasses: 0 })) {
    if (Math.abs(c.labelElevationMm / FT - level) > 1e-6 || c.points.some((p) => p.x / FT > 50)) continue;
    for (const [i, point] of c.points.entries()) {
      const previous = i === 0 ? (c.closed ? c.points.at(-1) : undefined) : c.points[i - 1];
      if (previous) sum += Math.hypot(point.x - previous.x, point.y - previous.y) / FT;
    }
  }
  return sum;
}
const edge = (z: number, third: number) => feet([[0, 0, z], [10, 0, z], [5, 5, third]], [[0, 1, 2]], z);

test("control: a contour crossing a plain slope", () => expect(feet([[0, 0, 56.9], [10, 0, 56.9], [10, 10, 57.1], [0, 10, 57.1]], [[0, 1, 2], [0, 2, 3]], 57)).toBeCloseTo(10));
test("control: a flat triangle on the level draws nothing", () => expect(feet([[0, 0, 57], [10, 0, 57], [5, 5, 57]], [[0, 1, 2]], 57)).toBe(0));
test.each([56.8, 57, 57.2, 57.4])("an edge on %f ft is drawn, whichever side the third corner is", (z) => {
  expect(edge(z, z + 0.1)).toBeCloseTo(10);
  expect(edge(z, z - 0.1)).toBeCloseTo(10);
});
test.each([56.8, 57, 57.2, 57.4])("an edge on %f ft shared by a rising and a falling triangle is drawn once in either face order", (z) => {
  const points: P[] = [[0, 0, z], [10, 0, z], [5, 5, z + 0.1], [5, -5, z - 0.1]];
  const faces: P[] = [[0, 1, 2], [1, 0, 3]];
  expect(feet(points, faces, z)).toBeCloseTo(10);
  expect(feet(points, [...faces].reverse(), z)).toBeCloseTo(10);
});

test("an edge within the elevation tolerance snaps onto the contour", () => {
  const z = 57;
  const justBelow = z - 0.25e-6 / FT;
  const points: P[] = [[0, 0, justBelow], [10, 0, justBelow], [5, 5, z - 0.1]];
  expect(feet(points, [[0, 1, 2]], z)).toBeCloseTo(10);
});

test("an edge outside the elevation tolerance is not snapped onto the contour", () => {
  const z = 57;
  const below = z - 2e-6 / FT;
  const points: P[] = [[0, 0, below], [10, 0, below], [5, 5, z - 0.1]];
  expect(feet(points, [[0, 1, 2]], z)).toBe(0);
});
