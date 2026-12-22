/**
 * @jest-environment node
 *
 * #1226: the trade-neutral measure under the structural member checks. A
 * member's oriented box and the stations along it where another solid
 * engages it, to a tenth of a millimetre, for a level, a sloped and a plumb
 * member.
 */
import { boxConvex, engagedInterval, frameBox, framePoint, frameStations, loftConvex, memberFrame, prismConvex, type Convex } from "../src";

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Convex => boxConvex({ min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } });

describe("memberFrame / engagedInterval", () => {
  // A 6 m beam along +x, 300 wide, 600 deep, top at 3000.
  const beam = [box(0, -150, 2400, 6000, 150, 3000)];
  const frame = memberFrame(beam, { x: 1, y: 0, z: 0 })!;

  it("fits the member's box: along, across, up", () => {
    expect(frame.axes[2].z).toBe(1);
    expect(frame.ranges[0][1] - frame.ranges[0][0]).toBeCloseTo(6000);
    expect(frame.ranges[1][1] - frame.ranges[1][0]).toBeCloseTo(300);
    expect(frame.ranges[2][1] - frame.ranges[2][0]).toBeCloseTo(600);
  });

  it("finds where a column engages the beam: at its end (a seat) or in the middle (a crossing)", () => {
    const [lo] = frame.ranges[0];
    const atEnd = engagedInterval(frame, 0, [box(5800, -200, 0, 6200, 200, 3000)])!;
    expect(atEnd[0] - lo).toBeCloseTo(5800, 0);
    expect(atEnd[1] - lo).toBeCloseTo(6000, 0);
    const middle = engagedInterval(frame, 0, [box(2800, -200, 0, 3200, 200, 4000)])!;
    expect([middle[0] - lo, middle[1] - lo].map((v) => Math.round(v))).toEqual([2800, 3200]);
    expect(engagedInterval(frame, 0, [box(7000, -200, 0, 7400, 200, 3000)])).toBeNull();
  });

  it("a thin probe under the bottom face reads only what is under it: a ledge, not a face beside the end", () => {
    const [[lo0, hi0], across, [lo2]] = frame.ranges;
    const probe = [[lo0 + 1, hi0 - 1], across, [lo2 - 25, lo2 + 1]] as const;
    // A ledge 100 deep under the last 100 mm.
    const ledge = engagedInterval(frame, 0, [box(5900, -400, 2300, 6300, 400, 2400)], probe)!;
    expect(Math.round(ledge[1] - ledge[0])).toBe(99);
    // A wall face the end butts against.
    expect(engagedInterval(frame, 0, [box(6000, -400, 0, 6300, 400, 4000)], probe)).toBeNull();
    // The probe as a solid sits under the beam.
    expect(Math.max(...frameBox(frame, probe).points.map((p) => p.z))).toBeCloseTo(2401);
  });

  it("measures stations along a diagonal slope with plumb cuts and vertical depth", () => {
    const ring = (x: number, y: number, z: number) => [
      { x, y, z }, { x: x - 80, y: y + 60, z }, { x: x - 80, y: y + 60, z: z + 200 }, { x, y, z: z + 200 },
    ];
    const body = loftConvex(ring(100, 200, 300), ring(1900, 2600, 1300));
    const f = memberFrame([body], { x: 1800, y: 2400, z: 1000 }, undefined, "plumb")!;
    const [[start, end], [left, right], [bottom, top]] = f.ranges;
    expect(end - start).toBeCloseTo(Math.hypot(3000, 1000));
    expect(right - left).toBeCloseTo(100);
    expect(top - bottom).toBeCloseTo(200);
    expect(frameStations(f, { x: 100, y: 200, z: 500 })[0]).toBeCloseTo(start);
    const q = framePoint(f, end, right, top);
    expect([q.x, q.y, q.z].map(Math.round)).toEqual([1820, 2660, 1500]);
  });

  it.each([-2250, 2250])("measures a 64 mm plan contact on a 3:4 slope (%i mm rise)", (rise) => {
    const ring = (x: number, z: number) => [
      { x, y: -50, z }, { x, y: 50, z }, { x, y: 50, z: z + 200 }, { x, y: -50, z: z + 200 },
    ];
    const body = loftConvex(ring(0, 0), ring(3000, rise));
    const f = memberFrame([body], { x: 3000, y: 0, z: rise }, undefined, "plumb")!;
    // A 3-4-5 triangle: 16 and 80 in plan are 20 and 100 along the beam.
    const interval = engagedInterval(f, 0, [box(16, -200, -500, 80, 200, 500)])!;
    expect(Math.abs(interval[0] - 20)).toBeLessThan(0.1);
    expect(Math.abs(interval[1] - 100)).toBeLessThan(0.1);
  });

  it("recovers the two rotated cuts, including the portion beyond the placement line", () => {
    // +90 degrees about a 4:3 slope takes the horizontal across direction to
    // (-0.6, 0, 0.8) and the vertical to (0.48, -0.8, 0.36).
    const start = [
      { x: 0, y: 0, z: 0 }, { x: -60, y: 0, z: 80 }, { x: 36, y: -160, z: 152 }, { x: 96, y: -160, z: 72 },
    ];
    const end = start.map(({ x, y, z }) => ({ x: x + 800, y, z: z + 600 }));
    const body = loftConvex(start, end);
    const frame = memberFrame([body], { x: 800, y: 0, z: 600 }, undefined, "rolled")!;
    for (const q of start) expect(frameStations(frame, q)[0]).toBeCloseTo(0);
    for (const q of end) expect(frameStations(frame, q)[0]).toBeCloseTo(1000);
    expect(frame.ranges.map(([lo, hi]) => Math.round(hi - lo))).toEqual([1000, 200, 100]);
    const rebuilt = frameBox(frame, frame.ranges);
    for (const q of body.points) expect(rebuilt.points.some((p) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 1e-6)).toBe(true);
  });

  it("works along a sloped member and up a plumb one", () => {
    const ramp = [prismConvex([{ x: 0, y: -150 }, { x: 6000, y: -150 }, { x: 6000, y: 150 }, { x: 0, y: 150 }], 0, 600)];
    expect(memberFrame(ramp, { x: 6000, y: 0, z: 300 })!.axes[0].z).toBeGreaterThan(0);
    const column = [box(-200, -200, 0, 200, 200, 3600)];
    const plumb = memberFrame(column, { x: 0, y: 0, z: 1 })!;
    const top = engagedInterval(plumb, 0, beam.map((b) => b))!;
    expect(Math.round(top[1] - top[0])).toBe(600);
    expect(Math.round(top[1] - plumb.ranges[0][0])).toBe(3000);
  });
});
