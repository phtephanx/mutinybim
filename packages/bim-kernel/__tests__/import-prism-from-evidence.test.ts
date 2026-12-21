/**
 * @jest-environment node
 *
 * `prismFromEvidence` reads an upright prism or cylinder from one exact extrusion, or from faces, and checks every
 * face against the prism it would store. It never rounds a shape into one: a slanted push is "tilted", and an outline
 * that doubles back, crosses or touches itself, or faces that leave a gap or overlap, give nothing.
 */
import { cornersAtTwoEnds, LYING_CYLINDER, matchesPrismFaces, OBLIQUE_PRISM, prismFromEvidence, TILTED_PRISM, TOO_MANY_CORNERS, type EvidencePrism } from "../src/import/prism-evidence";
import type { ImportExtrusion, ImportGeometry, ImportPoint } from "../src/import/types";

const P = (x: number, y: number, z: number): ImportPoint => ({ x, y, z });
type Q = readonly [number, number];

describe("prism end planes", () => {
  it("rejects a third separated projection without scanning the rest of a dense mesh", () => {
    const face = [P(0, 0, 0), P(1, 0, 500), P(0, 1, 1000)];
    const mesh = Array.from({ length: 4096 }, () => face);
    let reads = 0;
    expect(cornersAtTwoEnds(mesh, (v) => { reads++; return v.z; }, 0.01)).toBe(false);
    expect(reads).toBe(3);
  });

  it("checks the final extremes and the span-dependent tolerance on surviving axes", () => {
    const check = (...z: number[]) => cornersAtTwoEnds([z.map((v) => P(0, 0, v))], (v) => v.z, 0.01);
    expect(check(100, 0.009, 0, 99.991)).toBe(true);
    expect(check(0.009, 100, 0, 0.018)).toBe(false);
    expect(check(0, 0.009, 1)).toBe(false);
    expect(check(0, 0, 0)).toBe(false);
  });
});

function extrusion(outline: readonly Q[], z: number, along: ImportPoint, extra: Partial<ImportExtrusion> = {}): ImportGeometry {
  const solid: ImportExtrusion = { base: outline.map(([x, y]) => P(x, y, z)), along, ...extra };
  return { extrusions: [solid], bounds: null, unread: null, boxEvidence: extra.circle ? "circle" : "extrusion" };
}

/** The faces of the upright prism of `outline` (counter-clockwise) from `z0` to `z1`, top and bottom whole, each run outward. */
function prismFaces(outline: readonly Q[], z0: number, z1: number): ImportPoint[][] {
  const bottom = [...outline].reverse().map(([x, y]) => P(x, y, z0));
  const top = outline.map(([x, y]) => P(x, y, z1));
  const sides = outline.map(([x, y], i) => {
    const [u, v] = outline[(i + 1) % outline.length]!;
    return [P(x, y, z0), P(u, v, z0), P(u, v, z1), P(x, y, z1)];
  });
  return [bottom, top, ...sides];
}

const faces = (list: readonly (readonly ImportPoint[])[]): ImportGeometry => ({ extrusions: [], bounds: null, unread: "a mesh", boxEvidence: { faces: list } });

const L: Q[] = [[0, 0], [600, 0], [600, 200], [200, 200], [200, 500], [0, 500]];

/** The world outline of a proposed prism. */
function world(prism: EvidencePrism): Q[] {
  if (prism.shape.kind !== "extrusion") throw new Error("expected an extrusion");
  const a = (prism.rotationDeg * Math.PI) / 180;
  return prism.shape.profile.map((p): Q => [prism.origin.x + p.x * Math.cos(a) - p.y * Math.sin(a), prism.origin.y + p.x * Math.sin(a) + p.y * Math.cos(a)]);
}

function expectSameRing(got: readonly Q[], want: readonly Q[], digits = 6): void {
  expect(got).toHaveLength(want.length);
  const start = got.findIndex((p) => Math.abs(p[0] - want[0]![0]) < 1e-3 && Math.abs(p[1] - want[0]![1]) < 1e-3);
  expect(start).toBeGreaterThanOrEqual(0);
  want.forEach((p, i) => {
    expect(got[(start + i) % got.length]![0]).toBeCloseTo(p[0], digits);
    expect(got[(start + i) % got.length]![1]).toBeCloseTo(p[1], digits);
  });
}

/** A lying prism's corners in the world, as its part draws them: the type's (x, y, z) stood on its side at (-z, y, x), then turned and placed. */
function lyingCorners(found: EvidencePrism): ImportPoint[] {
  if (found.shape.kind !== "extrusion") throw new Error("expected an extrusion");
  const a = (found.rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const r = (n: number) => Math.round(n * 1e4) / 1e4 + 0;
  return sorted([0, found.height].flatMap((t) => found.shape.kind === "extrusion" ? found.shape.profile.map((q) => {
    const [x, y, z] = [-t, q.y, q.x];
    return P(r(found.origin.x + x * c - y * s), r(found.origin.y + x * s + y * c), r(found.origin.z + z));
  }) : []));
}

const sorted = (pts: ImportPoint[]): ImportPoint[] => [...pts].sort((p, q) => p.x - q.x || p.y - q.y || p.z - q.z);

const prism = (g: ImportGeometry, hint = 0): EvidencePrism => {
  const found = prismFromEvidence(g, hint);
  if (!found || typeof found === "string") throw new Error(`expected a prism, got ${String(found)}`);
  return found;
};

describe("prismFromEvidence: from one extrusion", () => {
  it.each([0, 30, 135, 271.5])("seats an L-shaped outline far from the origin at the hint's turn %s", (hint) => {
    const far = L.map(([x, y]): Q => [x + 1e7, y - 3e6]);
    const found = prism(extrusion(far, 250, P(0, 0, 2400)), hint);
    expect(found.rotationDeg).toBeCloseTo(hint, 9);
    expect(found.origin.z).toBe(250);
    expect(found.height).toBe(2400);
    expectSameRing(world(found), far, 5);
  });

  it("reads a push downward as a prism standing on its lower face", () => {
    const found = prism(extrusion(L, 1000, P(0, 0, -1000)));
    expect(found.origin.z).toBe(0);
    expect(found.height).toBe(1000);
  });

  it("stores a clockwise outline counter-clockwise, and leaves out repeated and in-line points", () => {
    const found = prism(extrusion([[0, 0], [0, 500], [0, 500], [200, 500], [200, 200], [400, 200], [600, 200], [600, 0], [0, 0]], 0, P(0, 0, 100)));
    expectSameRing(world(found), L);
  });

  it("reads a solid circle as an upright cylinder, its point the centre of its bottom", () => {
    const found = prism(extrusion([[100, 0], [0, 100], [-100, 0], [0, -100]].map(([x, y]): Q => [x! + 5e6, y! + 5e6]), 30, P(0, 0, 900), { circle: { centre: P(5e6, 5e6, 30), radius: 100 } }));
    expect(found).toEqual({ origin: { x: 5e6, y: 5e6, z: 30 }, rotationDeg: 0, height: 900, shape: { kind: "cylinder", radius: 100 } });
  });

  it("reads a prism pushed level, square across, as lying on its side", () => {
    const found = prism(extrusion(L.map(([x]): Q => [x, 0]), 0, P(0, 0, 0), { base: L.map(([x, y]) => P(0, x, y)), along: P(800, 0, 0) }));
    expect(found.lying).toBe(true);
    expect(lyingCorners(found)).toEqual(sorted([0, 800].flatMap((x) => L.map(([y, z]) => P(x, y, z)))));
  });

  it("says a level push at a slant to its outline is oblique, and a cylinder pushed level lies on its side", () => {
    expect(prismFromEvidence(extrusion(L.map(([x]): Q => [x, 0]), 0, P(0, 0, 0), { base: L.map(([x, y]) => P(0, x, y)), along: P(800, 10, 0) }))).toBe(OBLIQUE_PRISM);
    expect(prismFromEvidence(extrusion([[0, 0], [0, 100], [0, 200]], 0, P(0, 0, 0), { base: [P(0, 0, 0), P(0, 100, 100), P(0, 0, 200)], along: P(500, 0, 0), circle: { centre: P(0, 0, 100), radius: 100 } }))).toBe(LYING_CYLINDER);
  });

  it("calls a slanted push, or an outline not level, tilted", () => {
    expect(prismFromEvidence(extrusion(L, 0, P(1, 0, 1000)))).toBe(TILTED_PRISM);
    expect(prismFromEvidence(extrusion(L.map(([x, y]): Q => [x, y]), 0, P(0, 0, 1000), { base: L.map(([x, y], i) => P(x, y, i === 2 ? 0.01 : 0)) }))).toBe(TILTED_PRISM);
  });

  it("says when an outline has more real corners than a part keeps", () => {
    const star = Array.from({ length: 66 }, (_, i): Q => [(i % 2 ? 300 : 500) * Math.cos((i * Math.PI) / 33), (i % 2 ? 300 : 500) * Math.sin((i * Math.PI) / 33)]);
    expect(prismFromEvidence(extrusion(star, 0, P(0, 0, 100)))).toBe(TOO_MANY_CORNERS);
    expect(prism(extrusion(star.slice(0, 64), 0, P(0, 0, 100))).shape).toMatchObject({ kind: "extrusion" });
  });

  it.each<[string, Q[]]>([
    ["crosses itself", [[0, 0], [600, 400], [600, 0], [0, 400]]],
    ["touches itself at a corner", [[0, 0], [300, 0], [300, 300], [600, 300], [600, 600], [300, 600], [300, 300], [0, 300]]],
    ["doubles back (a spike)", [[0, 0], [600, 0], [900, 0], [600, 0], [600, 400], [0, 400]]],
    ["runs along one side twice", [[0, 0], [600, 0], [600, 400], [300, 400], [300, 0.0000001], [300, 400], [0, 400]]],
    ["has no area", [[0, 0], [300, 0], [600, 0]]],
  ])("gives nothing for an outline that %s", (_what, outline) => {
    expect(prismFromEvidence(extrusion(outline, 0, P(0, 0, 100)))).toBeNull();
  });

  it("gives nothing for holes, an outer bound only, cut tops, or a second solid", () => {
    expect(prismFromEvidence(extrusion(L, 0, P(0, 0, 100), { holes: [[P(50, 50, 0), P(100, 50, 0), P(100, 100, 0)]] }))).toBeNull();
    expect(prismFromEvidence(extrusion(L, 0, P(0, 0, 100), { outerBound: true }))).toBeNull();
    expect(prismFromEvidence(extrusion(L, 0, P(0, 0, 100), { topCuts: [{ point: P(0, 0, 50), normal: P(0, 0, 1) }] }))).toBeNull();
    const two = extrusion(L, 0, P(0, 0, 100));
    expect(prismFromEvidence({ ...two, extrusions: [...two.extrusions, ...two.extrusions] })).toBeNull();
  });

  it("does not take a faceted outline the reader recognised as a circle for a cylinder", () => {
    const octagon = Array.from({ length: 8 }, (_, i): Q => [100 * Math.cos((i * Math.PI) / 4), 100 * Math.sin((i * Math.PI) / 4)]);
    const g = extrusion(octagon, 0, P(0, 0, 100));
    const solid = { ...g.extrusions[0]!, circle: { centre: P(0, 0, 0), radius: 100 } };
    expect(prism({ ...g, extrusions: [solid] }).shape.kind).toBe("extrusion");
  });
});

describe("prismFromEvidence: from faces, every one checked", () => {
  it("leaves a large multi-level mesh linked at the reader's face and corner limits", () => {
    const face = Array.from({ length: 64 }, (_, i) => P(Math.cos(i * Math.PI / 32), Math.sin(i * Math.PI / 32), i % 3));
    expect(prismFromEvidence(faces(Array.from({ length: 4096 }, () => face)))).toBeNull();
  });

  it("reads an L-shaped prism from whole faces far from the origin", () => {
    const far = L.map(([x, y]): Q => [x - 2e6, y + 7e6]);
    const found = prism(faces(prismFaces(far, 100, 1100)), 30);
    expectSameRing(world(found), far, 5);
    expect(found.height).toBe(1000);
  });

  it("reads it from triangles, its sides split along their diagonals", () => {
    const list = prismFaces(L, 0, 1000).flatMap((f) => (f.length === 4 ? [[f[0]!, f[1]!, f[2]!], [f[0]!, f[2]!, f[3]!]] : [f]));
    expect(prism(faces(list)).height).toBe(1000);
  });

  it.each<[string, (list: ImportPoint[][]) => ImportPoint[][]]>([
    ["the top is missing", (list) => [list[0]!, ...list.slice(2)]],
    ["a side is missing", (list) => list.slice(0, -1)],
    ["a side is turned inward", (list) => list.map((f, i) => (i === 3 ? [...f].reverse() : f))],
    ["the bottom is turned up", (list) => list.map((f, i) => (i === 0 ? [...f].reverse() : f))],
    ["a top face doubles back along an internal edge", (list) => list.map((f, i) => i === 1 ? [f[0]!, P(50, 50, 1000), ...f] : f)],
    ["a face is there twice", (list) => [...list, list[2]!]],
    ["the top is a different outline", (list) => list.map((f, i) => (i === 1 ? [P(0, 0, 1000), P(600, 0, 1000), P(600, 200, 1000), P(0, 500, 1000)] : f))],
    ["a corner is at a third height", (list) => list.map((f, i) => (i === 2 ? [P(0, 0, 0), P(600, 0, 0), P(600, 0, 600), P(0, 0, 1000)] : f))],
  ])("gives nothing when %s", (_what, change) => {
    expect(prismFromEvidence(faces(change(prismFaces(L, 0, 1000))))).toBeNull();
  });

  it("refuses a top split across the notch of the L, so one triangle reaches outside it", () => {
    // Corners 0..5 of the L. A fan from corner 1 puts the triangle 1-3-5 over the notch, outside the outline,
    // while another covers the same area twice inside: the sum is right but the cover isn't.
    const z = 1000;
    const c = L.map(([x, y]) => P(x, y, z));
    const top = [[c[1]!, c[2]!, c[3]!], [c[1]!, c[3]!, c[5]!], [c[3]!, c[4]!, c[5]!], [c[1]!, c[5]!, c[0]!]];
    const list = prismFaces(L, 0, z);
    const found = prism(faces(list));
    expect(matchesPrismFaces([list[0]!, ...top, ...list.slice(2)], found)).toBe(false);
  });

  it("gives nothing for faces with a hole through them (two outlines on the bottom)", () => {
    const outer: Q[] = [[0, 0], [600, 0], [600, 600], [0, 600]];
    const inner: Q[] = [[200, 200], [200, 400], [400, 400], [400, 200]];
    const list = [...prismFaces(outer, 0, 100), ...prismFaces(inner, 0, 100).map((f) => [...f].reverse())];
    expect(prismFromEvidence(faces(list))).toBeNull();
  });
});

describe("prismFromEvidence: a right prism lying level, from faces", () => {
  /** The faces of the prism of `section` (across, up; counter-clockwise) pushed level from `o` along the turn `deg` for `length`. */
  function lyingFaces(section: readonly Q[], o: ImportPoint, deg: number, length: number): ImportPoint[][] {
    const a = (deg * Math.PI) / 180, d = P(Math.cos(a), Math.sin(a), 0), e = P(-Math.sin(a), Math.cos(a), 0);
    // Upright in (across, up, along), then laid down: a right-handed frame, so faces stay turned out.
    return prismFaces(section, 0, length).map((f) => f.map((p) => P(o.x + e.x * p.x + d.x * p.z, o.y + e.y * p.x + d.y * p.z, o.z + p.y)));
  }
  const corners = (section: readonly Q[], o: ImportPoint, deg: number, length: number) => sorted(lyingFaces(section, o, deg, length).flat().filter((p, i, all) => all.findIndex((q) => q.x === p.x && q.y === p.y && q.z === p.z) === i).map((p) => P(Math.round(p.x * 1e4) / 1e4 + 0, Math.round(p.y * 1e4) / 1e4 + 0, Math.round(p.z * 1e4) / 1e4 + 0)));
  /** A sleeper's cross-section: a trapezoid, its top and bottom level. */
  const SLEEPER: Q[] = [[-130, 0], [130, 0], [110, 180], [-110, 180]];

  it.each([0, 30, 135, 271.5])("reads an L lying along the turn %s far from the origin, its corners where the file has them", (deg) => {
    const o = P(3e6, -2e6, 450);
    const found = prism(faces(lyingFaces(L, o, deg, 2400)), deg);
    expect(found.lying).toBe(true);
    expect(found.height).toBeCloseTo(2400, 6);
    expect(found.rotationDeg).toBeCloseTo(((deg % 360) + 360) % 360, 9);
    expect(lyingCorners(found)).toEqual(corners(L, o, deg, 2400));
  });

  it("runs the part's x the way nearer the file's turn, the same shape either way", () => {
    const o = P(0, 0, 0);
    const ahead = prism(faces(lyingFaces(SLEEPER, o, 30, 2600)), 20);
    const back = prism(faces(lyingFaces(SLEEPER, o, 30, 2600)), 200);
    expect([ahead.rotationDeg, back.rotationDeg].map((r) => Math.round(r))).toEqual([30, 210]);
    expect(lyingCorners(ahead)).toEqual(lyingCorners(back));
    // The cross-section is symmetric across: both runs store the same outline.
    expect(sorted(ahead.shape.kind === "extrusion" ? ahead.shape.profile.map((q) => P(q.x, q.y, 0)) : [])).toEqual(sorted(back.shape.kind === "extrusion" ? back.shape.profile.map((q) => P(q.x, q.y, 0)) : []));
  });

  it("reads its two ends to the file's stated precision, as an upright prism reads its bottom and top", () => {
    // One corner of the far end two thousandths of a millimetre short of it.
    const list = lyingFaces(SLEEPER, P(0, 0, 0), 0, 2600);
    const off = list.map((f) => f.map((p) => (p.x === 2600 && p.y === 130 && p.z === 0 ? P(2600 - 0.002, p.y, p.z) : p)));
    expect(off.flat().some((p) => p.x === 2600 - 0.002)).toBe(true);
    const at = (precisionMm?: number): ImportGeometry => ({ extrusions: [], bounds: null, unread: "a mesh", boxEvidence: { faces: off, ...(precisionMm !== undefined ? { precisionMm } : {}) } });
    expect(prismFromEvidence(at(), 0)).toBeNull();
    const found = prism(at(0.01), 0);
    expect(found.lying).toBe(true);
    expect(found.height).toBeCloseTo(2600, 2);
    // Trusted only to a hundredth of a millimetre, whatever the file states, as standing up.
    const far = off.map((f) => f.map((p) => (p.x === 2600 - 0.002 ? P(2600 - 0.02, p.y, p.z) : p)));
    expect(prismFromEvidence({ extrusions: [], bounds: null, unread: "a mesh", boxEvidence: { faces: far, precisionMm: 1000 } }, 0)).toBeNull();
  });

  it("reads a sleeper, whose corners are at only two heights, as lying, not upright", () => {
    const found = prism(faces(lyingFaces(SLEEPER, P(0, 0, 0), 90, 2600)), 90);
    expect(found.lying).toBe(true);
    expect(lyingCorners(found)).toEqual(corners(SLEEPER, P(0, 0, 0), 90, 2600));
  });

  it("reads it from triangles", () => {
    const list = lyingFaces(L, P(0, 0, 0), 45, 1000).flatMap((f) => (f.length === 4 ? [[f[0]!, f[1]!, f[2]!], [f[0]!, f[2]!, f[3]!]] : [f]));
    expect(prism(faces(list), 45).lying).toBe(true);
  });

  it.each<[string, (list: ImportPoint[][]) => ImportPoint[][]]>([
    ["an end is missing", (list) => [list[0]!, ...list.slice(2)]],
    ["a side is missing", (list) => list.slice(0, -1)],
    ["a side is turned inward", (list) => list.map((f, i) => (i === 3 ? [...f].reverse() : f))],
    ["a face is there twice", (list) => [...list, list[2]!]],
    ["one end is cut at a slant (a mitre)", (list) => list.map((f) => f.map((p) => (p.x > 500 ? P(p.x + p.z * 0.1, p.y, p.z) : p)))],
    ["one corner is a hundredth of a millimetre out", (list) => list.map((f) => f.map((p) => (p.x === 1000 && p.y === 0 && p.z === 500 ? P(p.x, p.y, 500.01) : p)))],
  ])("gives nothing when %s", (_what, change) => {
    expect(prismFromEvidence(faces(change(lyingFaces(L, P(0, 0, 0), 0, 1000))))).toBeNull();
  });
});
