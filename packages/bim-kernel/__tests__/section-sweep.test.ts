/**
 * @jest-environment node
 *
 * A section swept along a path (`sweepSection`): a closed, outward-facing body
 * whose volume is the section's area times the length its centroid travels,
 * mitred plumb at every corner, and refused in words when it can't be built.
 */
import { sectionSweepProblem, sweepSection, type SweptSection, type Vec2 } from "../src";

const square = (x0: number, x1: number, y0: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const flat = (pts: readonly [number, number][], z = 0) => pts.map(([x, y]) => ({ x, y, z }));

function volume(m: SweptSection): number {
  let v = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t]!, m.indices[t + 1]!, m.indices[t + 2]!].map((i) => [m.positionsMm[3 * i]!, m.positionsMm[3 * i + 1]!, m.positionsMm[3 * i + 2]!] as const);
    v += a![0] * (b![1] * c![2] - b![2] * c![1]) - a![1] * (b![0] * c![2] - b![2] * c![0]) + a![2] * (b![0] * c![1] - b![1] * c![0]);
  }
  return v / 6;
}

/** Every edge, by position, is used once each way: the mesh is closed and consistently wound. */
function closedAndWound(m: SweptSection): boolean {
  const key = (i: number) => `${m.positionsMm[3 * i]!.toFixed(4)},${m.positionsMm[3 * i + 1]!.toFixed(4)},${m.positionsMm[3 * i + 2]!.toFixed(4)}`;
  const edges = new Map<string, number>();
  for (let t = 0; t < m.indices.length; t += 3) {
    const tri = [m.indices[t]!, m.indices[t + 1]!, m.indices[t + 2]!].map(key);
    for (let e = 0; e < 3; e++) {
      const a = tri[e]!;
      const b = tri[(e + 1) % 3]!;
      edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1);
    }
  }
  for (const [edge, count] of edges) {
    const [a, b] = edge.split(">");
    if (count !== 1 || edges.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

describe("sweepSection", () => {
  it("sweeps a straight run: the body is the section's area times the run, capped and facing out", () => {
    const m = sweepSection(square(0, 200, 0, 300), flat([[0, 0], [5000, 0]], 3000))!;
    expect(m).not.toBeNull();
    expect(volume(m)).toBeCloseTo(200 * 300 * 5000, 0);
    expect(closedAndWound(m)).toBe(true);
    // x is to the left of travel (north for an eastward run), y up from the path's z.
    const ys = m.positionsMm.filter((_, i) => i % 3 === 1);
    const zs = m.positionsMm.filter((_, i) => i % 3 === 2);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([0, 200]);
    expect([Math.min(...zs), Math.max(...zs)]).toEqual([3000, 3300]);
    expect(m.uvs.length / 2).toBe(m.positionsMm.length / 3);
  });

  it("mitres a corner: the inside of a left turn is shorter by the section's offset on each leg", () => {
    // Centroid 50 mm to the left of an L turning left: each leg loses 50 mm at the corner.
    const m = sweepSection(square(0, 100, 0, 100), flat([[0, 0], [1000, 0], [1000, 1000]]))!;
    expect(volume(m)).toBeCloseTo(100 * 100 * (950 + 950), 0);
    expect(closedAndWound(m)).toBe(true);
    // The mitre is plumb on the bisector: the inside corner sits at (900, 100), the outside at the path's corner.
    const pts = new Set<string>();
    for (let i = 0; i < m.positionsMm.length; i += 3) pts.add(`${Math.round(m.positionsMm[i]!)},${Math.round(m.positionsMm[i + 1]!)}`);
    expect(pts.has("900,100")).toBe(true);
    expect(pts.has("1000,0")).toBe(true);
  });

  it("closes a loop with no caps: a cornice to the right of a counter-clockwise footprint runs round its outside", () => {
    // 4 x 4 m footprint; the section stands 0..150 mm outside it (to the right of travel), so its centroid path is 4 x (4000 + 150).
    const loop = flat([[0, 0], [4000, 0], [4000, 4000], [0, 4000]], 2700);
    const m = sweepSection(square(-150, 0, 0, 250), loop, true)!;
    expect(volume(m)).toBeCloseTo(150 * 250 * 4 * (4000 + 150), -1);
    expect(closedAndWound(m)).toBe(true);
    // The same loop with its first point repeated last is the same body.
    const repeated = sweepSection(square(-150, 0, 0, 250), [...loop, loop[0]!])!;
    expect(volume(repeated)).toBeCloseTo(volume(m), 3);
    // One convex piece per leg for a rectangular section.
    expect(m.convex).toHaveLength(4);
  });

  it("carries the section at each point's own height up a rake", () => {
    const m = sweepSection(square(0, 100, 0, 100), [{ x: 0, y: 0, z: 0 }, { x: 4000, y: 0, z: 2000 }])!;
    // A plumb-cut sloped prism has the same volume as a level one of the same plan length.
    expect(volume(m)).toBeCloseTo(100 * 100 * 4000, 0);
    expect(closedAndWound(m)).toBe(true);
  });

  it("splits a concave section into convex pieces and shades its gentle curve smooth", () => {
    // An L-shaped band: a 300 x 60 mm fascia over a 100 x 200 mm drip.
    const l: Vec2[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 300, y: 200 }, { x: 300, y: 260 }, { x: 0, y: 260 }];
    const m = sweepSection(l, flat([[0, 0], [2000, 0]]))!;
    expect(m.convex.length).toBeGreaterThanOrEqual(2);
    expect(volume(m)).toBeCloseTo((100 * 200 + 300 * 60) * 2000, 0);
    // A half round of 16 sides: its 15 gentle corners share one vertex per ring, its two sharp ones keep two.
    const half: Vec2[] = Array.from({ length: 17 }, (_, i) => ({ x: 100 * Math.cos((Math.PI * i) / 16), y: 100 * Math.sin((Math.PI * i) / 16) }));
    const ridge = sweepSection(half, flat([[0, 0], [1000, 0]]))!;
    expect(closedAndWound(ridge)).toBe(true);
    const sideVertices = 2 * (17 + 2); // 15 smooth corners once, the two sharp ends twice, per ring
    expect(ridge.positionsMm.length / 3).toBe(sideVertices + 2 * 17);
  });

  it("refuses what it can't build, in words", () => {
    expect(sectionSweepProblem(square(0, 100, 0, 100), flat([[0, 0]]))).toMatch(/at least two points/);
    expect(sectionSweepProblem([{ x: 0, y: 0 }, { x: 300, y: 100 }, { x: 300, y: 0 }, { x: 0, y: 200 }], flat([[0, 0], [1000, 0]]))).toMatch(/section crosses or touches itself/);
    expect(sectionSweepProblem(square(0, 100, 0, 100), flat([[0, 0], [1000, 0], [0, 10]]))).toMatch(/turns more than 150° at point 2/);
    expect(sectionSweepProblem(square(0, 100, 0, 100), flat([[0, 0], [1000, 0], [1000, 0.2], [2000, 0.2]]))).toMatch(/leg 2 is shorter than 1 mm/);
    // A 600 mm deep cornice can't turn the corners of a 1 m wide pier: the inside mitres meet.
    const tight = flat([[0, 0], [1000, 0], [1000, 1000], [0, 1000]]);
    expect(sectionSweepProblem(square(0, 600, 0, 100), tight, true, "metric")).toMatch(/leg 1 is too short for a section 600 mm wide/);
    expect(sectionSweepProblem(square(0, 609.6, 0, 100), tight, true)).toMatch(/leg 1 is too short for a section 2'-0" wide/);
    expect(sweepSection(square(0, 600, 0, 100), flat([[0, 0], [1000, 0], [1000, 1000], [0, 1000]]), true)).toBeNull();
    // The same cornice outside the pier is fine.
    expect(sectionSweepProblem(square(-600, 0, 0, 100), flat([[0, 0], [1000, 0], [1000, 1000], [0, 1000]]), true)).toBeNull();
  });
});
