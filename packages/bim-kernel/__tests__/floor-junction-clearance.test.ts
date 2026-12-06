// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { asElementId, HOST_VOID_POINT, measureFloorJunctionClearance, type BimElement, type Vec2, type Wall } from "../src";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "../src/packs";
import { element, twoLevels } from "./a13a-fixtures";

const rectangle = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
];

function storedBase(...stations: [number, number][]) {
  return stations.map(([atMm, baseMm]) => ({ atMm, baseMm, topMm: 2500 }));
}

function fixture({ outline = rectangle(-500, -500, 6500, 1000), holes, face, offsetMm = 0 }: {
  outline?: Vec2[]; holes?: Vec2[][]; face?: "top" | "underside"; offsetMm?: number;
} = {}) {
  const m = twoLevels();
  m.ok({ type: "update_level", levelId: "L1", elevationMm: 3500 });
  m.ok({ type: "create_element", kind: "slab", elementId: "slab", levelId: "L2",
    placement: { kind: "area", outline, holes }, size: { thicknessMm: 200 } });
  m.ok({ type: "create_element", kind: "wall", elementId: "wall", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } },
    size: { thicknessMm: 200 }, baseSurface: { to: "floor", elementId: "slab", face, offsetMm } });
  const wall = element(m.head, "wall"), slab = element(m.head, "slab");
  if (wall.kind !== "wall" || wall.placement?.kind !== "line" || slab.kind !== "slab") throw new Error("Expected a wall and slab");
  return { wall, slab, placement: wall.placement, elements: m.head.elements,
    measure: (saved: Partial<Wall> = {}) => measureFloorJunctionClearance(m.head.elements, { ...wall, ...saved }, slab) };
}

describe("wall base to explicitly bound floor", () => {
  it.each([
    { face: undefined, offsetMm: 75, expectedZ: 4075 },
    { face: "underside" as const, offsetMm: -50, expectedZ: 3750 },
  ])("measures a native binding at the selected face and offset $offsetMm", ({ face, offsetMm, expectedZ }) => {
    const { measure, placement } = fixture({ face, offsetMm });
    expect(placement.startOffsetMm).toBe(expectedZ - 3500);
    const witness = { stationMm: 0, point: { x: 0, y: 0 }, offAxis: false, wallBaseMm: expectedZ, deltaMm: 0 };
    expect(measure()).toMatchObject({ low: witness, high: witness });
  });

  it("measures both sides of a stepped stored base relative to the intended floor height", () => {
    const { measure } = fixture({ offsetMm: 25 });
    // At the step the base is first 100 mm too high, then 125 mm too low. The wall top stays level.
    const result = measure({ bodyProfile: storedBase([0, 525], [2250, 625], [2250, 400], [6000, 525]) });
    expect(result.low).toMatchObject({ stationMm: 2250, wallBaseMm: 4125, deltaMm: -100 });
    expect(result.high).toMatchObject({ stationMm: 2250, wallBaseMm: 3900, deltaMm: 125 });
  });

  it("uses the saved line's base offsets when the body has no profile", () => {
    const { measure, placement } = fixture();
    const result = measure({ bodyProfile: undefined, height: 9000, placement: { ...placement, startOffsetMm: 560, endOffsetMm: 460 } });
    expect(result.low).toMatchObject({ stationMm: 0, wallBaseMm: 4060, deltaMm: -60 });
    expect(result.high).toMatchObject({ stationMm: 6000, wallBaseMm: 3960, deltaMm: 40 });
    const levelBase = measure({ bodyProfile: undefined, height: 9000, placement: { ...placement, startOffsetMm: 0, endOffsetMm: 0 } });
    expect(levelBase.low).toMatchObject({ wallBaseMm: 3500, deltaMm: 500 });
  });

  it("clips to the slab before measuring the base, including off-axis contact", () => {
    const { measure } = fixture({ outline: rectangle(2000, 75, 6500, 1000) });
    const result = measure({ bodyProfile: storedBase([0, 1200], [2000, 500], [4500, 440], [6000, 500]) });
    expect(result.low).toMatchObject({ stationMm: 2000, point: { x: 2000, y: 75 }, offAxis: true, deltaMm: 0 });
    expect(result.high).toMatchObject({ stationMm: 4500, point: { x: 4500, y: 75 }, wallBaseMm: 3940, deltaMm: 60 });
    expect(fixture({ outline: rectangle(-500, 101, 6500, 1000) }).measure()).toEqual({ low: null, high: null });
  });

  it("has no measured floor where a shaft contains the entire wall strip", () => {
    const shaft = rectangle(-100, -150, 6100, 150).reverse();
    expect(fixture({ holes: [shaft] }).measure()).toEqual({ low: null, high: null });
  });

  it.each([
    { holeTop: 150, lowStation: 0, lowY: 0, lowDelta: -5, offAxis: false },
    { holeTop: 75, lowStation: 2400, lowY: 75, lowDelta: -1200, offAxis: true },
  ])("measures only material under a wall crossing a slab opening ending at y=$holeTop", ({ holeTop, lowStation, lowY, lowDelta, offAxis }) => {
    const opening = rectangle(1500, -150, 3500, holeTop).reverse();
    const { measure } = fixture({ holes: [opening] });
    const result = measure({ bodyProfile: storedBase([0, 505], [1500, 500], [2400, 1700], [3500, 500], [4800, 445], [6000, 500]) });
    expect(result.low).toMatchObject({ stationMm: lowStation, point: { x: lowStation, y: lowY }, deltaMm: lowDelta, offAxis });
    expect(result.high).toMatchObject({ stationMm: 4800, point: { x: 4800, y: 0 }, deltaMm: 55 });
  });

  it("excludes only the slab hosting a registered cutter even when its other inputs are unavailable", () => {
    const { elements, wall, slab } = fixture();
    const other = { ...slab, id: asElementId("other-slab") };
    const shaftIn = (hostId: string) => ({ id: asElementId("shaft"), kind: "zz.shaft", version: 1, authoredRev: {}, hostId } as unknown as BimElement);
    const voidOf = jest.fn(() => null);
    const pack = definePack({ id: "zz", name: "Shaft fixture", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
      contribute(HOST_VOID_POINT, [{ kind: "zz.shaft", label: "Shaft", hostKinds: ["slab"],
        voidOf,
      }]),
    ]);
    withPackSet(PackSet.create([pack]), () => {
      const measureWithCutIn = (hostId: string) => measureFloorJunctionClearance({ ...elements, [other.id]: other, shaft: shaftIn(hostId) }, wall, slab);
      expect(measureWithCutIn(other.id).low).toMatchObject({ wallBaseMm: 4000, deltaMm: 0 });
      expect(measureWithCutIn(slab.id)).toEqual({ low: null, high: null });
      expect(voidOf).not.toHaveBeenCalled();
    });
  });

  it("measures a legacy slab with its level in the partition", () => {
    const { elements, wall, slab } = fixture();
    const legacy = { ...slab, placement: undefined };
    expect(legacy.partition?.level).toBe("Level 2");
    const result = measureFloorJunctionClearance({ ...elements, slab: legacy }, wall, legacy);
    expect(result.low).toMatchObject({ wallBaseMm: 4000, deltaMm: 0 });
  });

  it("does not substitute a similarly named storey for a missing placement level", () => {
    const { elements, wall, slab } = fixture();
    const { L2: missing, ...remaining } = elements;
    if (missing?.kind !== "level") throw new Error("Expected the slab's level");
    const coincidentName = { ...missing, id: asElementId("other-L2") };
    expect(measureFloorJunctionClearance({ ...remaining, [coincidentName.id]: coincidentName }, wall, slab)).toEqual({ low: null, high: null });
  });

  it("leaves unsupported slab elevations unmeasured", () => {
    const { elements, wall, slab } = fixture();
    if (slab.placement?.kind !== "area") throw new Error("Expected an area placement");
    for (const change of [{ offsetMm: 200 }, { vertical: "bottom" as const }, { slope: { directionDeg: 90, rise: 0.1 } }]) {
      const placed = { ...slab, placement: { ...slab.placement, ...change } };
      expect(measureFloorJunctionClearance({ ...elements, slab: placed }, wall, placed)).toEqual({ low: null, high: null });
    }
  });

  it("requires the named slab on the wall's base", () => {
    const { measure, placement, wall, slab, elements } = fixture();
    expect(measure({ placement: { ...placement, baseSurface: { to: "floor" } } })).toEqual({ low: null, high: null });
    expect(measure({ placement: { ...placement, baseSurface: undefined, topSurface: placement.baseSurface } })).toEqual({ low: null, high: null });
    const other = { ...slab, id: asElementId("other-slab") };
    expect(measureFloorJunctionClearance({ ...elements, [other.id]: other }, wall, other)).toEqual({ low: null, high: null });
  });
});
