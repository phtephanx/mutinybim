/** @jest-environment node */
import {
  hollowRectangleSection, memberSectionAreaMm2, memberSectionHoleOutline, netSectionProperties, sectionHoleProblem, sectionProperties,
  type BimElement, type SectionPoint,
} from "../src";

/**
 * A section with one void (step 1 of hollow member sections): validation and net properties. Expected values are worked
 * from the rectangle formulas (A = bh, I = bh³/12, parallel axis for an offset void), not from the code under test.
 */
const rect = (x0: number, x1: number, y0: number, y1: number): SectionPoint[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const OUTER = rect(-100, 100, -50, 50); // 200 wide, 100 deep
const CENTRED = rect(-80, 80, -30, 30); // 160 x 60
const turn90 = (pts: readonly SectionPoint[]) => pts.map((p) => ({ x: -p.y, y: p.x }));
const beam = (extra: Record<string, unknown>) => ({ kind: "beam", id: "b", widthMm: 200, depthMm: 100, sectionOutline: OUTER, ...extra }) as unknown as BimElement;
const column = (extra: Record<string, unknown>) => ({ kind: "column", id: "c", size: { x: 200, y: 100 }, sectionOutline: OUTER, ...extra }) as unknown as BimElement;

describe("net section properties", () => {
  it("rejects invalid boundaries before subtracting or dividing", () => {
    const repeated = [...OUTER, OUTER[0]!];
    expect(sectionHoleProblem(repeated, CENTRED)).toMatch(/outline is invalid/);
    expect(() => netSectionProperties(repeated)).toThrow(RangeError);
    expect(() => netSectionProperties(OUTER, OUTER)).toThrow(/touch/);
    expect(() => netSectionProperties(OUTER, rect(120, 140, 10, 30))).toThrow(/inside/);
    expect(memberSectionHoleOutline(column({ sectionHole: [null, null, null] }))).toBeNull();
  });

  it("rejects an edge through a notch even when every corner is inside", () => {
    const notched = [[0, 0], [8, 0], [8, 8], [6, 8], [6, 2], [2, 2], [2, 8], [0, 8]].map(([x, y]) => ({ x: x!, y: y! }));
    expect(sectionHoleProblem(notched, rect(1, 7, 4, 6))).toMatch(/cross/);
  });

  it("retains the small section's centroidal moments near the coordinate limit", () => {
    const solid = rect(19996, 20000, 19996, 20000);
    const props = netSectionProperties(solid, rect(19997, 19999, 19997, 19999));
    expect(props.areaMm2).toBe(12);
    expect(props.cxMm).toBe(19998);
    expect(props.cyMm).toBe(19998);
    expect(props.ixMm4).toBeCloseTo(20, 9);
    expect(props.iyMm4).toBeCloseTo(20, 9);
    expect(sectionProperties(solid).ixMm4).toBeCloseTo(256 / 12, 9);
    // Off-centre fractional corners exposed cancellation in origin-based subtraction.
    const offset = rect(19996.1, 19999.3, 19996.3, 19998.7);
    const shifted = offset.map(p => ({ x: p.x - 19998, y: p.y - 19998 }));
    const near = netSectionProperties(rect(-2, 2, -2, 2), shifted);
    const far = netSectionProperties(solid, offset);
    expect(far.areaMm2).toBeCloseTo(near.areaMm2, 9);
    expect(far.ixMm4).toBeCloseTo(near.ixMm4, 9);
    expect(far.iyMm4).toBeCloseTo(near.iyMm4, 9);
  });

  it("a solid section is unchanged: the same area and moment the solid function gives", () => {
    const net = netSectionProperties(OUTER);
    const solid = sectionProperties(OUTER);
    expect(net.areaMm2).toBeCloseTo(20000, 6);
    expect(net.ixMm4).toBeCloseTo(solid.ixMm4, 3);
    expect(net.ixMm4).toBeCloseTo((200 * 100 ** 3) / 12, 3);
    expect(net.iyMm4).toBeCloseTo((100 * 200 ** 3) / 12, 3);
  });

  it("a centred void: A = 20000 − 9600, I = outer − void about the shared centroid", () => {
    const net = netSectionProperties(OUTER, CENTRED);
    expect(net.areaMm2).toBeCloseTo(10400, 6);
    expect(net.cxMm).toBeCloseTo(0, 9);
    expect(net.cyMm).toBeCloseTo(0, 9);
    expect(net.ixMm4).toBeCloseTo((200 * 100 ** 3) / 12 - (160 * 60 ** 3) / 12, 2); // 13 786 666.67
    expect(net.iyMm4).toBeCloseTo((100 * 200 ** 3) / 12 - (60 * 160 ** 3) / 12, 2); // 46 186 666.67
  });

  it("an off-centre void moves the centroid toward the material and takes the parallel-axis term", () => {
    // 40 x 40 void on x −80…−40, y −20…20: area 1600, centroid (−60, 0).
    const net = netSectionProperties(OUTER, rect(-80, -40, -20, 20));
    expect(net.areaMm2).toBeCloseTo(18400, 6);
    expect(net.cxMm).toBeCloseTo(96000 / 18400, 9); // (0·20000 − (−60)·1600) / 18400
    expect(net.cyMm).toBeCloseTo(0, 9);
    expect(net.ixMm4).toBeCloseTo((200 * 100 ** 3) / 12 - (40 * 40 ** 3) / 12, 2); // 16 453 333.33
    // About x: outer 66 666 666.67 − void (40·40³/12 + 1600·60²) = 60 693 333.33, less A·cx² = 96000² / 18400.
    expect(net.iyMm4).toBeCloseTo(60_693_333.3333 - 96000 ** 2 / 18400, 1); // 60 192 463.8
  });

  it("winding of either ring does not change the result", () => {
    const a = netSectionProperties(OUTER, CENTRED);
    const b = netSectionProperties([...OUTER].reverse(), [...CENTRED].reverse());
    expect(b.areaMm2).toBeCloseTo(a.areaMm2, 6);
    expect(b.ixMm4).toBeCloseTo(a.ixMm4, 3);
    expect(b.iyMm4).toBeCloseTo(a.iyMm4, 3);
  });

  it("turning the whole section a quarter turn swaps Ix and Iy and keeps the area", () => {
    const a = netSectionProperties(OUTER, CENTRED);
    const b = netSectionProperties(turn90(OUTER), turn90(CENTRED));
    expect(b.areaMm2).toBeCloseTo(a.areaMm2, 6);
    expect(b.ixMm4).toBeCloseTo(a.iyMm4, 2);
    expect(b.iyMm4).toBeCloseTo(a.ixMm4, 2);
  });
});

describe("void validation", () => {
  it("accepts a void completely inside, either winding", () => {
    expect(sectionHoleProblem(OUTER, CENTRED)).toBeNull();
    expect(sectionHoleProblem(OUTER, [...CENTRED].reverse())).toBeNull();
  });

  it("refuses a void outside the outline", () => {
    expect(sectionHoleProblem(OUTER, rect(200, 260, -10, 10))).toMatch(/inside/);
  });

  it("refuses a void that crosses the outline", () => {
    expect(sectionHoleProblem(OUTER, rect(60, 140, -10, 10))).toMatch(/inside|cross/);
  });

  it("refuses a void that touches the outline along an edge or at a corner", () => {
    expect(sectionHoleProblem(OUTER, rect(-100, -40, -20, 20))).toMatch(/inside|touch/); // flush with the left edge
    expect(sectionHoleProblem(OUTER, rect(40, 100, 20, 50))).toMatch(/inside|touch/); // shares the top-right corner
  });

  it("refuses a void that crosses itself, or has no area, or too few corners", () => {
    const bowtie = [{ x: -20, y: -20 }, { x: 20, y: 20 }, { x: 20, y: -20 }, { x: -20, y: 20 }];
    expect(sectionHoleProblem(OUTER, bowtie)).toMatch(/void is invalid/);
    expect(sectionHoleProblem(OUTER, rect(-20, 20, 0, 0))).toMatch(/void is invalid/);
    expect(sectionHoleProblem(OUTER, [{ x: 0, y: 0 }, { x: 10, y: 0 }])).toMatch(/void is invalid/);
  });
});

describe("a member's void", () => {
  it("is kept for a beam and a column when it fits their own outline", () => {
    expect(memberSectionHoleOutline(beam({ sectionHole: CENTRED }))).toHaveLength(4);
    expect(memberSectionHoleOutline(column({ sectionHole: CENTRED }))).toHaveLength(4);
  });

  it("is dropped, never half-kept, when invalid or without an outline of its own", () => {
    expect(memberSectionHoleOutline(beam({ sectionHole: rect(-100, -40, -20, 20) }))).toBeNull();
    expect(memberSectionHoleOutline(beam({ sectionHole: CENTRED, sectionOutline: undefined }))).toBeNull();
    expect(memberSectionHoleOutline(beam({}))).toBeNull();
  });

  it("measures a member with a valid void by its net area, and one without by its outline", () => {
    expect(memberSectionAreaMm2(beam({}))).toBeCloseTo(20000, 6);
    expect(memberSectionAreaMm2(beam({ sectionHole: CENTRED }))).toBeCloseTo(10400, 6);
    // A void that isn't inside the outline is ignored, so the member is the solid it was.
    expect(memberSectionAreaMm2(beam({ sectionHole: [{ x: 500, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 50 }] }))).toBeCloseTo(20000, 6);
  });
});

it("builds the same rectangular ring about its centre or below its top edge", () => {
  const size = { widthMm: 100, depthMm: 200, wallMm: 5 };
  for (const verticalDatum of ["center", "top"] as const) {
    const section = hollowRectangleSection({ ...size, verticalDatum });
    if (!section) throw new Error("Expected a hollow section");
    const { outline, sectionHole, areaMm2 } = section;
    const top = verticalDatum === "top" ? 0 : 100;
    expect(Math.max(...outline.map(p => p.y))).toBe(top);
    expect(Math.max(...sectionHole.map(p => p.y))).toBe(top - 5);
    expect(areaMm2).toBe(2900);
    expect(netSectionProperties(outline, sectionHole).areaMm2).toBe(areaMm2);
  }
  for (const wallMm of [0, -1, 50, 60, Infinity, NaN]) expect(hollowRectangleSection({ ...size, wallMm })).toBeNull();
  expect(hollowRectangleSection({ ...size, depthMm: 10 })).toBeNull();
});
