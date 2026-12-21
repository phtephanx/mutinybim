/**
 * @jest-environment node
 * @mutinybim-bare-kernel
 */
// SPDX-License-Identifier: Apache-2.0
import { type Frame, type Loop, type SolidEngine, type SolidProgram, type SolidStep, type TriangleMesh } from "../src";
import { nodeManifoldEngine } from "../testing/node-manifold";

/**
 * A loft between sections with the same number of corners joins them corner
 * to corner, so each side of a rectangular transition is one flat trapezoid.
 * Matching by distance round the perimeter joined a corner of one rectangle to
 * a point part-way along an edge of the other, and creased every side.
 */

type P3 = [number, number, number];

const XY = (z = 0): Frame => ({ origin: [0, 0, z], uAxis: [1, 0, 0], vAxis: [0, 1, 0], normal: [0, 0, 1] });
/** A section across x: width along y, height along z (the plane a duct transition's openings lie on). */
const YZ = (x = 0): Frame => ({ origin: [x, 0, 0], uAxis: [0, 1, 0], vAxis: [0, 0, 1], normal: [1, 0, 0] });
const rect = (w: number, h: number, cx = 0, cy = 0): Loop => [
  [cx - w / 2, cy - h / 2],
  [cx + w / 2, cy - h / 2],
  [cx + w / 2, cy + h / 2],
  [cx - w / 2, cy + h / 2],
];
const circle = (r: number, n = 32): Loop => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)] as const);
const loftOf = (...sections: { frame: Frame; loop: Loop }[]): SolidProgram => {
  const step: SolidStep = { id: "t", operation: "join", op: { kind: "loft", sections } };
  return { steps: [step], circularSegments: 32 };
};

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: P3): number => Math.hypot(a[0], a[1], a[2]);

function triangles(m: TriangleMesh): [P3, P3, P3][] {
  const p = (i: number): P3 => [m.positions[i * 3] ?? 0, m.positions[i * 3 + 1] ?? 0, m.positions[i * 3 + 2] ?? 0];
  const out: [P3, P3, P3][] = [];
  for (let t = 0; t < m.indices.length; t += 3) out.push([p(m.indices[t] ?? 0), p(m.indices[t + 1] ?? 0), p(m.indices[t + 2] ?? 0)]);
  return out;
}

function volume(m: TriangleMesh): number {
  let v = 0;
  for (const [a, b, c] of triangles(m)) v += dot(a, cross(b, c)) / 6;
  return v;
}

/** Every edge is used once in each direction: a closed surface with a consistent winding. */
function isClosed(m: TriangleMesh): boolean {
  const key = (p: P3) => p.map((v) => Math.round(v * 1000)).join(",");
  const edges = new Map<string, number>();
  for (const [a, b, c] of triangles(m)) {
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) edges.set(`${key(p)}>${key(q)}`, (edges.get(`${key(p)}>${key(q)}`) ?? 0) + 1);
  }
  for (const [edge, count] of edges) {
    const [p, q] = edge.split(">");
    if (count !== 1 || edges.get(`${q}>${p}`) !== 1) return false;
  }
  return true;
}

/**
 * The triangles that aren't on an end cap, grouped into flat faces: triangles
 * whose planes agree (normals within 0.01°, offsets within 0.01 mm; positions
 * are single precision). `axis` is the coordinate the end caps are constant in.
 */
function sideFaces(m: TriangleMesh, axis: 0 | 1 | 2, ends: readonly [number, number]): [P3, P3, P3][][] {
  const faces: { normal: P3; offset: number; tris: [P3, P3, P3][] }[] = [];
  for (const tri of triangles(m)) {
    if (ends.some((e) => tri.every((p) => Math.abs(p[axis] - e) < 1e-6))) continue;
    const n = cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]));
    const l = len(n);
    const normal: P3 = [n[0] / l, n[1] / l, n[2] / l];
    const offset = dot(normal, tri[0]);
    const face = faces.find((f) => dot(f.normal, normal) > 1 - 1.5e-8 && Math.abs(f.offset - offset) < 0.01);
    if (face) face.tris.push(tri);
    else faces.push({ normal, offset, tris: [tri] });
  }
  return faces.map((f) => f.tris);
}

const corners = (tris: readonly [P3, P3, P3][]): string[] => [...new Set(tris.flat().map((p) => p.map((v) => Math.round(v * 1000) / 1000 + 0).join(",")))].sort();

let engine: SolidEngine;
beforeAll(async () => {
  engine = await nodeManifoldEngine();
});

describe("a loft between rectangles of different proportions", () => {
  // A wide, shallow opening to a narrower, deeper one, 610 mm apart.
  const from = rect(801, 94);
  const to = rect(356, 254);
  const length = 610;

  it("has four flat sides, each a trapezoid between matching corners", () => {
    const m = engine.evaluate(loftOf({ frame: YZ(0), loop: from }, { frame: YZ(length), loop: to }));
    const faces = sideFaces(m, 0, [0, length]);
    // Eight side triangles in four planes, two to a plane.
    expect(faces.map((f) => f.length)).toEqual([2, 2, 2, 2]);
    for (const tris of faces) {
      const quad = corners(tris);
      expect(quad).toHaveLength(4);
      // Two corners on each opening, on the same side of both.
      expect(quad.filter((c) => c.startsWith("0,"))).toHaveLength(2);
      expect(quad.filter((c) => c.startsWith(`${length},`))).toHaveLength(2);
    }
    // The solid's only corners are the eight the two rectangles have.
    expect(corners(triangles(m))).toHaveLength(8);
    expect(m.triangleCount).toBe(12);
    expect(isClosed(m)).toBe(true);
    // A prismatoid: h/6 (A1 + A2 + 4 Am), Am the mid section, its sides the averages.
    const mid = ((801 + 356) / 2) * ((94 + 254) / 2);
    expect(volume(m)).toBeCloseTo((length / 6) * (801 * 94 + 356 * 254 + 4 * mid), -1);
  });

  it("stays flat with the outlet moved off the axis", () => {
    const m = engine.evaluate(loftOf({ frame: YZ(0), loop: from }, { frame: YZ(length), loop: rect(356, 254, 420, -180) }));
    const faces = sideFaces(m, 0, [0, length]);
    expect(faces.map((f) => f.length)).toEqual([2, 2, 2, 2]);
    for (const tris of faces) expect(corners(tris)).toHaveLength(4);
    expect(m.triangleCount).toBe(12);
    expect(isClosed(m)).toBe(true);
    expect(volume(m)).toBeGreaterThan(0);
  });

  it("does not rotate the pairing when an outlet is far off both axes", () => {
    const m = engine.evaluate(loftOf({ frame: XY(0), loop: rect(800, 100) }, { frame: XY(200), loop: rect(200, 400, 800, -350) }));
    expect(sideFaces(m, 2, [0, 200]).map((face) => face.length)).toEqual([2, 2, 2, 2]);
    expect(isClosed(m)).toBe(true);
    // The offset translates every intermediate section without changing its area.
    expect(volume(m)).toBeCloseTo((200 / 6) * (800 * 100 + 4 * 500 * 250 + 200 * 400), -1);
  });

  it("pairs the same corners whichever corner or direction each outline starts from", () => {
    const expected = corners(triangles(engine.evaluate(loftOf({ frame: YZ(0), loop: from }, { frame: YZ(length), loop: to }))));
    const turned = (loop: Loop, by: number): Loop => loop.map((_, i) => loop[(i + by) % loop.length]!);
    for (const by of [1, 2, 3]) {
      for (const outlet of [turned(to, by), [...turned(to, by)].reverse()]) {
        const m = engine.evaluate(loftOf({ frame: YZ(0), loop: from }, { frame: YZ(length), loop: outlet }));
        const faces = sideFaces(m, 0, [0, length]);
        expect(faces.map((f) => f.length)).toEqual([2, 2, 2, 2]);
        expect(corners(triangles(m))).toEqual(expected);
        expect(isClosed(m)).toBe(true);
        expect(volume(m)).toBeGreaterThan(0);
      }
    }
  });

  it("keeps every span flat through three rectangular sections", () => {
    const m = engine.evaluate(loftOf({ frame: XY(0), loop: rect(800, 100) }, { frame: XY(300), loop: rect(500, 300) }, { frame: XY(700), loop: rect(200, 600, 150, 0) }));
    // Four sides per span; a side of one span is never in the plane of the next.
    const faces = sideFaces(m, 2, [0, 700]);
    expect(faces.map((f) => f.length)).toEqual([2, 2, 2, 2, 2, 2, 2, 2]);
    expect(corners(triangles(m))).toHaveLength(12);
    expect(isClosed(m)).toBe(true);
  });
});

describe("a loft between other sections", () => {
  it("is the same prism a translated outline sweeps, however far it leans", () => {
    const hex: Loop = Array.from({ length: 6 }, (_, i) => [50 * Math.cos((Math.PI * i) / 3), 30 * Math.sin((Math.PI * i) / 3)] as const);
    const moved: Loop = hex.map(([u, v]) => [u + 900, v - 400] as const);
    const m = engine.evaluate(loftOf({ frame: XY(0), loop: hex }, { frame: XY(200), loop: moved }));
    const faces = sideFaces(m, 2, [0, 200]);
    expect(faces.map((f) => f.length)).toEqual([2, 2, 2, 2, 2, 2]);
    for (const tris of faces) expect(corners(tris)).toHaveLength(4);
    // Cavalieri: base area times height, whatever the lean. Hexagon area = 3√3/2 · a · b for semi-axes a, b.
    expect(volume(m)).toBeCloseTo(((3 * Math.sqrt(3)) / 2) * 50 * 30 * 200, 0);
    expect(isClosed(m)).toBe(true);
  });

  it("makes a round taper of flat facets when both rounds have the same number of corners", () => {
    // The second round starts a third of a turn on, and runs the other way.
    const small: Loop = [...circle(100, 24)].reverse().map((_, i, all) => all[(i + 8) % 24]!);
    const m = engine.evaluate(loftOf({ frame: XY(0), loop: circle(300, 24) }, { frame: XY(400), loop: small }));
    const faces = sideFaces(m, 2, [0, 400]);
    expect(faces.map((f) => f.length)).toEqual(Array.from({ length: 24 }, () => 2));
    for (const tris of faces) expect(corners(tris)).toHaveLength(4);
    // A frustum on a 24-sided base: h/3 (A1 + A2 + √(A1 A2)), A = 12 r² sin 15°.
    const area = (r: number) => 12 * r * r * Math.sin(Math.PI / 12);
    expect(volume(m) / ((400 / 3) * (area(300) + area(100) + Math.sqrt(area(300) * area(100))))).toBeCloseTo(1, 5);
    expect(isClosed(m)).toBe(true);
  });

  it("caps an outline whose first corner is the mean of its corners", () => {
    // A channel, starting at an inner corner that can't see its far arm. The extra corners along its straight sides put the mean there.
    const channel = (k: number): Loop =>
      ([[-50, -50], [-50, 300], [-300, 300], [-300, -210], [-300, -290], [-300, -300], [-100, -300], [100, -300], [300, -300], [300, 300], [50, 300], [50, -50]] as const).map(([u, v]) => [u * k, v * k] as const);
    const area = 600 * 600 - 100 * 350;
    const m = engine.evaluate(loftOf({ frame: XY(0), loop: channel(1) }, { frame: XY(100), loop: channel(0.5) }));
    expect(isClosed(m)).toBe(true);
    expect(volume(m)).toBeCloseTo((100 / 3) * area * (1 + 0.25 + 0.5), -1);
    // Each end is covered once: no cap triangle crosses the channel's opening, or is turned over.
    for (const [z, out, k] of [[0, -1, 1], [100, 1, 0.25]] as const) {
      const cap = triangles(m).filter((tri) => tri.every((p) => Math.abs(p[2] - z) < 1e-6));
      const areas = cap.map((tri) => (cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]))[2] * out) / 2);
      for (const a of areas) expect(a).toBeGreaterThanOrEqual(0);
      expect(areas.reduce((sum, a) => sum + a, 0)).toBeCloseTo(area * k, 3);
      for (const tri of cap) {
        const mid = [(tri[0][0] + tri[1][0] + tri[2][0]) / 3, (tri[0][1] + tri[1][1] + tri[2][1]) / 3] as const;
        const scale = z === 0 ? 1 : 0.5;
        if (areas[cap.indexOf(tri)]! > 1e-6) expect(Math.abs(mid[0]) < 50 * scale && mid[1] > -50 * scale).toBe(false);
      }
    }
  });

  it("joins the nearer corners where the sections turn a corner", () => {
    // An opening facing +x to one facing +z, a quarter turn about y: each corner pairs with the one on its own side.
    const up: Frame = { origin: [600, 0, 600], uAxis: [1, 0, 0], vAxis: [0, -1, 0], normal: [0, 0, 1] };
    const m = engine.evaluate(loftOf({ frame: YZ(0), loop: rect(400, 200) }, { frame: up, loop: rect(200, 400) }));
    expect(isClosed(m)).toBe(true);
    expect(volume(m)).toBeGreaterThan(0);
    expect(corners(triangles(m))).toHaveLength(8);
    // The two sides (y = ±200) stay flat; no triangle crosses from one side to the other.
    for (const tri of triangles(m)) {
      const ys = tri.map((p) => Math.sign(Math.round(p[1])));
      if (ys.every((y) => y !== 0)) expect(new Set(ys).size).toBeLessThanOrEqual(2);
    }
    const flat = sideFaces(m, 1, [-200, 200]);
    expect(triangles(m).length - flat.reduce((sum, f) => sum + f.length, 0)).toBe(4);
  });

  it("joins the nearer corners when the outlines start on different edges", () => {
    // Two 400 mm squares, a corner of one 10° past the ray both outlines are started from and a corner of the other
    // 5° short of it: the ray crosses a different edge of each. Joined a corner on, the solid would twist 75°.
    const square = (deg: number): Loop => [0, 1, 2, 3].map((k) => {
      const a = ((45 + 90 * k + deg) * Math.PI) / 180;
      return [200 * Math.SQRT2 * Math.cos(a), 200 * Math.SQRT2 * Math.sin(a)] as const;
    });
    const m = engine.evaluate(loftOf({ frame: XY(0), loop: square(-35) }, { frame: XY(500), loop: square(-50) }));
    expect(isClosed(m)).toBe(true);
    expect(volume(m)).toBeGreaterThan(0);
    // Every side edge runs between corners 15° apart about the axis.
    for (const tri of triangles(m)) {
      for (const [p, q] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]] as const) {
        if (Math.abs(p[2] - q[2]) < 1) continue;
        const turn = Math.abs(Math.atan2(p[1], p[0]) - Math.atan2(q[1], q[0])) * (180 / Math.PI);
        const between = Math.min(turn, 360 - turn);
        // A side's own edge (15°) or the diagonal across it (75° or 105°), never a corner further round.
        expect([15, 75, 105].some((deg) => Math.abs(between - deg) < 0.01)).toBe(true);
      }
    }
    const sideEdges = triangles(m).flatMap((tri) => [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]] as const).filter(([p, q]) => Math.abs(p[2] - q[2]) > 1);
    const direct = sideEdges.filter(([p, q]) => {
      const turn = Math.abs(Math.atan2(p[1], p[0]) - Math.atan2(q[1], q[0])) * (180 / Math.PI);
      return Math.abs(Math.min(turn, 360 - turn) - 15) < 0.01;
    });
    // Four edges between matched corners, each shared by two triangles.
    expect(direct).toHaveLength(8);
  });

  it("gives the same solid each time for a square turned an eighth, where two pairings are as near", () => {
    const diamond: Loop = [[150, 0], [0, 150], [-150, 0], [0, -150]];
    const build = () => engine.evaluate(loftOf({ frame: XY(0), loop: rect(300, 300) }, { frame: XY(300), loop: diamond }));
    const m = build();
    expect(isClosed(m)).toBe(true);
    expect(volume(m)).toBeGreaterThan(0);
    expect(Array.from(build().positions)).toEqual(Array.from(m.positions));
    expect(Array.from(build().indices)).toEqual(Array.from(m.indices));
  });

  it("still matches a rectangle to a round by distance round the outline", () => {
    const m = engine.evaluate(loftOf({ frame: XY(0), loop: rect(600, 400) }, { frame: XY(500), loop: circle(150, 48) }));
    expect(isClosed(m)).toBe(true);
    const v = volume(m);
    expect(v).toBeGreaterThan(Math.PI * 150 * 150 * 500);
    expect(v).toBeLessThan(600 * 400 * 500);
    // The round's 48 corners and the rectangle's 4 are all still corners of the solid.
    const pts = corners(triangles(m));
    expect(pts.filter((c) => c.endsWith(",500")).length).toBeGreaterThanOrEqual(48);
    expect(pts).toEqual(expect.arrayContaining(["300,200,0", "-300,200,0", "300,-200,0", "-300,-200,0"]));
  });

  it.each([
    ["a later section is round", [{ frame: XY(0), loop: rect(800, 100) }, { frame: XY(300), loop: rect(400, 300) }, { frame: XY(600), loop: circle(100) }], [0, 300]],
    ["an earlier section is round", [{ frame: XY(0), loop: circle(100) }, { frame: XY(300), loop: rect(400, 300) }, { frame: XY(600), loop: rect(800, 100, 100, 50) }], [300, 600]],
  ] as const)("keeps a rectangular span flat when %s", (_, sections, [low, high]) => {
    const m = engine.evaluate(loftOf(...sections));
    expect(isClosed(m)).toBe(true);
    expect(volume(m)).toBeGreaterThan(0);
    // Between the two rectangles every triangle lies in one of four planes.
    const span = triangles(m).filter((tri) => tri.every((p) => p[2] > low - 1e-6 && p[2] < high + 1e-6) && !tri.every((p) => Math.abs(p[2] - tri[0][2]) < 1e-6));
    const planes: P3[] = [];
    for (const tri of span) {
      const n = cross(sub(tri[1], tri[0]), sub(tri[2], tri[0]));
      const l = len(n);
      const normal: P3 = [n[0] / l, n[1] / l, n[2] / l];
      if (!planes.some((p) => dot(p, normal) > 1 - 1.5e-8)) planes.push(normal);
    }
    expect(span.length).toBeGreaterThan(0);
    expect(planes).toHaveLength(4);
  });
});
