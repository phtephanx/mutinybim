/** @jest-environment node */
import { containsPoint, unionPolygons } from "../src/placement/outline-union";
import { signedPolygonArea, subtractPlanPrisms, type PlanPoint } from "../src/placement/area-pieces";

const polygonArea = (p: readonly PlanPoint[]) => Math.abs(signedPolygonArea(p));
const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

describe("unionPolygons", () => {
  const ok = (r: ReturnType<typeof unionPolygons>) => {
    if (!r.ok) throw new Error(r.message);
    return r.points;
  };
  it("joins two overlapping rectangles into an exact L (area, not a bounding box)", () => {
    const u = ok(unionPolygons(rect(0, 0, 6000, 2000), rect(0, 0, 2000, 6000)));
    expect(u).toHaveLength(6);
    expect(polygonArea(u)).toBeCloseTo(6000 * 2000 + 2000 * 6000 - 2000 * 2000, 3);
    expect(containsPoint(u, { x: 5000, y: 5000 })).toBe(false);
    expect(containsPoint(u, { x: 1000, y: 5000 })).toBe(true);
  });
  it("is order and winding independent", () => {
    const a = rect(0, 0, 6000, 2000);
    const b = rect(1000, 1000, 3000, 5000);
    const x = ok(unionPolygons(a, b));
    const y = ok(unionPolygons([...b].reverse(), a));
    expect(polygonArea(x)).toBeCloseTo(polygonArea(y), 6);
    expect(polygonArea(x)).toBeCloseTo(12_000_000 + 8_000_000 - 2_000_000, 3);
  });
  it("joins three in turn, area counted once", () => {
    let u = ok(unionPolygons(rect(0, 0, 4000, 2000), rect(3000, 0, 7000, 2000)));
    u = ok(unionPolygons(u, rect(3000, 1000, 5000, 5000)));
    expect(polygonArea(u)).toBeCloseTo(14_000_000 + 2000 * 3000, 3);
  });
  it("joins footprints that only share an edge, and one fully inside another", () => {
    expect(polygonArea(ok(unionPolygons(rect(0, 0, 2000, 2000), rect(2000, 0, 5000, 2000))))).toBeCloseTo(10_000_000, 3);
    expect(polygonArea(ok(unionPolygons(rect(0, 0, 5000, 5000), rect(1000, 1000, 2000, 2000))))).toBeCloseTo(25_000_000, 3);
  });
  it("refuses separate, corner-touching and hole-making footprints in words", () => {
    expect(unionPolygons(rect(0, 0, 1000, 1000), rect(5000, 5000, 6000, 6000))).toMatchObject({ ok: false, reason: "disjoint" });
    expect(unionPolygons(rect(0, 0, 1000, 1000), rect(1000, 1000, 2000, 2000))).toMatchObject({ ok: false, reason: "touch_at_point" });
    const u = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 9000 }, { x: 6000, y: 9000 }, { x: 6000, y: 3000 }, { x: 3000, y: 3000 }, { x: 3000, y: 9000 }, { x: 0, y: 9000 }];
    expect(unionPolygons(u, rect(2000, 8000, 7000, 10000))).toMatchObject({ ok: false, reason: "hole" });
    expect(unionPolygons([{ x: 0, y: 0 }, { x: 1, y: 1 }], rect(0, 0, 1, 1))).toMatchObject({ ok: false, reason: "invalid" });
  });
});

it("splits the extrusion only inside the vertical overlap with a rotated cutter", () => {
  const host = { outline: rect(0, 0, 1000, 1000), fromMm: 0, toMm: 1000 };
  const cut = { outline: [{ x: 500, y: 0 }, { x: 1000, y: 500 }, { x: 500, y: 1000 }, { x: 0, y: 500 }], fromMm: 100, toMm: 900 };
  const slabs = subtractPlanPrisms(host, [cut, cut, { ...cut, fromMm: 1000, toMm: 5000 }]);
  const volume = slabs.reduce((v, sl) => v + polygonArea(sl.outline) * (sl.toMm - sl.fromMm), 0);
  expect(volume).toBe(600_000_000);
});
