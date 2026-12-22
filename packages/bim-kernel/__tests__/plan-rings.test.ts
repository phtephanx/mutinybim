/** @jest-environment node */
import { areaPlacementMatchesOutline, measuredPlanRings, measuredValue, planRings, type BimElement } from "../src";

const sq = (x0: number, y0: number, s: number) => [{ x: x0, y: y0 }, { x: x0 + s, y: y0 }, { x: x0 + s, y: y0 + s }, { x: x0, y: y0 + s }];
const el = (record: Record<string, unknown>) => record as unknown as BimElement;

it("compares area placements at the writer's precision and rejects stale outlines", () => {
  const outline = sq(0, 0, 1000);
  expect(areaPlacementMatchesOutline(outline, { outline: sq(0.0004, 0, 1000) })).toBe(true);
  expect(areaPlacementMatchesOutline(outline, { outline: sq(0.0006, 0, 1000) })).toBe(false);
  expect(areaPlacementMatchesOutline(outline, { outline: outline.slice(0, 3) })).toBe(false);
});

describe("planRings", () => {
  it("reads a slab's holes from its area placement, beside its flat outline", () => {
    const rings = planRings(el({ id: "s", kind: "slab", outline: sq(0, 0, 1000), thickness: 150, placement: { kind: "area", levelId: "L1", outline: sq(0, 0, 1000), holes: [sq(100, 100, 200)] } }));
    expect(rings?.outline).toEqual(sq(0, 0, 1000));
    expect(rings?.holes).toEqual([sq(100, 100, 200)]);
  });

  it("uses slab placement holes despite stale flat fields, withholding invalid net area and volume", () => {
    const outline = sq(0, 0, 1000);
    const slab = (holes: unknown) => el({ id: "s", kind: "slab", outline, holes: [], thickness: 100, placement: { kind: "area", outline, holes } });
    expect(measuredPlanRings(slab([sq(200, 200, 100)]))?.netAreaMm2).toBe(990000);
    for (const holes of [[[{}]], [sq(800, 800, 500)], [sq(200, 200, 200), sq(300, 300, 200)]]) {
      const s = slab(holes);
      expect(measuredPlanRings(s)).toBeNull();
      expect(measuredValue({ s }, "s", "qto.area")).toBeNull();
      expect(measuredValue({ s }, "s", "qto.volume")).toBeNull();
      expect(measuredValue({ s }, "s", "qto.count")).toBe(1);
    }
  });

  it("reads a ceiling's own holes, and a flat field wins over the placement", () => {
    expect(planRings(el({ id: "c", kind: "ceiling", outline: sq(0, 0, 1000), holes: [sq(10, 10, 50)] }))?.holes).toEqual([sq(10, 10, 50)]);
    expect(planRings(el({ id: "c", kind: "ceiling", outline: sq(0, 0, 1000), holes: [], placement: { kind: "area", outline: sq(0, 0, 1000), holes: [sq(1, 1, 5)] } }))?.holes).toEqual([]);
  });

  it("reads an area placement alone, gives a room no holes, and has nothing for a wall", () => {
    expect(planRings(el({ id: "r", kind: "architecture.roof", placement: { kind: "area", outline: sq(0, 0, 500) } }))).toEqual({ outline: sq(0, 0, 500), holes: [] });
    expect(planRings(el({ id: "room", kind: "room", outline: sq(0, 0, 500) }))?.holes).toEqual([]);
    expect(planRings(el({ id: "w", kind: "wall", start: { x: 0, y: 0 }, end: { x: 1, y: 0 } }))).toBeNull();
  });
});
