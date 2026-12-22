import { convexBoundary, measurePair, penetration, planarGap, plateSolid, plateSolids } from "../src";

const plate = (points: readonly number[][]) => ({
  outline: convexBoundary(points.map(([x, y]) => ({ x: x!, y: y! })))!,
  z0: 0, z1: 100,
});

it("retains the separating axis of a long, slightly tapered plate", () => {
  const a = plate([[0, 0], [100000, 0], [100000, 100], [0, 104]]);
  const b = plate([[99900, 101], [99950, 101], [99950, 111], [99900, 111]]);
  // At x = 99900 the tapered edge reaches y = 100.004, short of y = 101.
  expect(penetration(plateSolid(a), plateSolid(b))).toBeLessThan(0);
});

it("does not infer full coverage from a rounded area ratio", () => {
  const a = plate([[0, 0], [600, 0], [600, 2000], [0, 2000]]);
  const b = plate([[0.001, 0], [600, 0], [600, 2000], [0, 2000], [0, 0.001]]);
  expect(planarGap(a, { ...b, z0: -100, z1: 0 }, "underside", a.outline)?.fullCoverage).toBe(false);
});

it("refuses concave and crossed rings instead of filling them in", () => {
  expect(plate([[0, 0], [10, 0], [4, 4], [10, 10], [0, 10]]).outline).toBeNull();
  expect(plate([[0, 0], [10, 10], [10, 0], [0, 10]]).outline).toBeNull();
});

it("distinguishes 2 mm of air from 2 mm of penetration with nearly collinear first corners", () => {
  const base = plateSolid(plate([[0, 0], [10, 0], [100, 1e-13], [900, 1e-10], [900, 800], [0, 800]]));
  const panel = plate([[200, 100], [700, 100], [700, 600], [200, 600]]);
  const tilt = { at: { x: 200, y: 100 }, rise: { x: 0.2, y: 0.15 } };
  const depth = (low: number) => penetration(base, plateSolid({ ...panel, tilt, z0: low, z1: low + 100 }));
  expect(depth(102)).toBeCloseTo(-2);
  expect(depth(98)).toBeCloseTo(2);
});

it("measures partial coverage with either winding of the source face", () => {
  const a = plate([[0, 0], [600, 0], [600, 2000], [0, 2000]]);
  const b = plate([[300, 0], [900, 0], [900, 2000], [300, 2000]]);
  for (const outline of [a.outline, [...a.outline].reverse()]) {
    expect(planarGap({ ...a, outline }, { ...b, z0: -120, z1: -20 }, "underside", outline))
      .toMatchObject({ fullCoverage: false, coverage: 0.5, coveredAreaM2: 0.6, minGapMm: 20, maxGapMm: 20 });
  }
});

it("measures gap extrema only within the patch at a nearly coincident edge", () => {
  const a = plate([[0, -10], [1000, -10], [1000, 1800], [0, 1800]]);
  const b = plate([[0, 0], [1000, 0], [1000, 1000], [0, 1000]]);
  const tilt = { at: { x: 0, y: 0 }, rise: { x: 0.1, y: 0 } };
  // Gap is 200 - 0.1x on the covered interval 100 <= x <= 900.
  for (const offset of [0, 8e-10]) {
    const patch = plate([[100, -offset], [900, -2 * offset], [900, 1800], [100, 1800]]);
    expect(planarGap(a, { ...b, z0: -300, z1: -200, tilt }, "underside", patch.outline))
      .toMatchObject({ fullCoverage: false, coveredAreaM2: expect.closeTo(0.8), minGapMm: 110, maxGapMm: 190 });
  }
});

function longPlates() {
  const run = 100000, other = 99995, slope = 1 / run, steeper = 1 / other;
  const a = plate([[-run, -1001], [run, -999], [run, 1], [-run, -1]]);
  const b = plate([[-other, -1], [other, 1], [other, 1001], [-other, 999]]);
  const tilt = { at: { x: 0, y: 0 }, rise: { x: slope - steeper / 2, y: -0.5 } };
  const lower = plateSolid({ ...a, z0: -100, z1: 0 });
  const upper = (z0: number) => plateSolid({ ...b, tilt, z0, z1: z0 + 100 });
  return { lower, upper, slope };
}

it("distinguishes contact from overlap across nearly parallel long edges", () => {
  const { lower, upper, slope } = longPlates();
  // On A, y - slope * x + z <= 0. On B the same expression is at least z0.
  expect(penetration(lower, upper(0))).toBeCloseTo(0, 8);
  expect(penetration(lower, upper(1e-5))).toBeLessThan(0);
  expect(penetration(lower, upper(-1e-5))).toBeCloseTo(1e-5 / Math.hypot(1, slope, 1), 9);
});

it("does not classify a narrow air gap as a clash in either order", () => {
  const { lower, upper } = longPlates();
  expect(measurePair([lower], [upper(1e-5)], 1).kind).toBe("gap");
  expect(measurePair([upper(1e-5)], [lower], 1).kind).toBe("gap");
});

it("clips openings on both faces once, including a hole wholly inside the inspected patch", () => {
  const panel = plate([[0, 0], [1000, 0], [1000, 1000], [0, 1000]]);
  const hole = (left: number) => plate([[left, 200], [left + 200, 200], [left + 200, 800], [left, 800]]).outline;
  const top = { ...panel, holes: [hole(200)] };
  const low = { ...panel, holes: [hole(300).reverse()], z0: -120, z1: -20 };
  expect(planarGap(top, low, "underside", panel.outline)).toMatchObject({
    fullCoverage: false, coverage: expect.closeTo(0.82), minGapMm: 20, maxGapMm: 20,
  });
  const strip = plate([[250, 250], [300, 250], [300, 750], [250, 750]]).outline;
  expect(planarGap(top, low, "underside", strip)).toEqual({
    fullCoverage: false, coverage: 0, interfaceAreaM2: 0.025, coveredAreaM2: 0,
  });
});

it("keeps a bore clear but detects the same object clipping its rim", () => {
  const panel = plate([[0, 0], [1000, 0], [1000, 1000], [0, 1000]]);
  const opening = plate([[200, 200], [800, 200], [800, 800], [200, 800]]).outline;
  const material = plateSolids({ ...panel, holes: [opening] });
  if (!material?.length) throw new Error("Missing plate material");
  const probe = (x: number) => plateSolid(plate([[x, 300], [x + 100, 300], [x + 100, 500], [x, 500]]));
  const depth = (x: number) => Math.max(...material.map(piece => penetration(piece, probe(x))));
  expect(depth(250)).toBeLessThan(0);
  expect(depth(190)).toBeCloseTo(10);
  expect(plateSolids({ ...panel, holes: [opening, opening] })).toBeNull();
});
