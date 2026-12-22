/**
 * @jest-environment node
 *
 * The occluder lookup behind every hidden line (plans, sections, 3D views,
 * part previews, linked hidden lines) must find exactly the faces that can
 * hide an edge, and look at few others however far the drawing reaches. A
 * site's ground a kilometre wide beside pipe fittings a few millimetres wide
 * once made it look at every fitting for every edge.
 */
import { FaceIndex, splitHidden, type Face, type ProjPoint } from "../src/drawing/projection";

/** The same numbers every run. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A convex face with `sides` corners about (u, v), on the plane near = a*u + b*v + c. */
function face(id: number, u: number, v: number, r: number, sides: number, turn: number, near: number, slope: readonly [number, number] = [0, 0]): Face {
  const [a, b] = slope;
  const c = near - a * u - b * v;
  const poly = Array.from({ length: sides }, (_, i) => {
    const t = turn + (2 * Math.PI * i) / sides;
    const q = { u: u + r * Math.cos(t), v: v + r * Math.sin(t) };
    return { ...q, near: a * q.u + b * q.v + c };
  });
  const us = poly.map((q) => q.u);
  const vs = poly.map((q) => q.v);
  return { owner: `f${id}`, piece: id, poly, a, b, c, minU: Math.min(...us), minV: Math.min(...vs), maxU: Math.max(...us), maxV: Math.max(...vs), light: 1, meanNear: near };
}

/** Looks at every face for every edge. */
class EveryFace extends FaceIndex {
  constructor(private readonly all: readonly Face[]) {
    super();
  }
  override along(_a: ProjPoint, _b: ProjPoint, _behind: number, visit: (f: Face) => boolean): void {
    for (const f of this.all) if (visit(f)) return;
  }
}

class Counting extends FaceIndex {
  visited = 0;
  override along(a: ProjPoint, b: ProjPoint, behind: number, visit: (f: Face) => boolean): void {
    super.along(a, b, behind, (f) => {
      this.visited += 1;
      return visit(f);
    });
  }
}

/** One wide ground, then clusters of small parts spread over a kilometre. */
function site(random: () => number, faces: number): Face[] {
  const out = [face(0, 500_000, 500_000, 700_000, 4, 0.4, 0)];
  while (out.length < faces) {
    const at = [random() * 1e6, random() * 1e6] as const;
    for (let i = 0; i < 40 && out.length < faces; i++) {
      out.push(face(out.length, at[0] + random() * 8000, at[1] + random() * 8000, 5 + random() ** 3 * 2500, 3 + Math.floor(random() * 4), random() * 6, 1 + random() * 4000, [(random() - 0.5) * 2, (random() - 0.5) * 2]));
    }
  }
  return out;
}

function edgesOver(random: () => number, faces: readonly Face[], count: number): Array<[ProjPoint, ProjPoint]> {
  return Array.from({ length: count }, () => {
    const f = faces[1 + Math.floor(random() * (faces.length - 1))]!;
    const reach = random() < 0.1 ? 60_000 : 3000;
    const p = (): ProjPoint => ({ u: f.poly[0]!.u + (random() - 0.5) * reach, v: f.poly[0]!.v + (random() - 0.5) * reach, near: random() * 3000 - 500 });
    const a = p();
    // Drawings are full of level and upright lines.
    const kind = random();
    const b = p();
    return [a, kind < 0.25 ? { ...b, v: a.v } : kind < 0.5 ? { ...b, u: a.u } : b];
  });
}

test("hidden lines come out exactly as if every face were tried", () => {
  const random = rng(7);
  const faces = site(random, 1500);
  const index = new FaceIndex();
  for (const f of faces) index.add(f);
  const every = new EveryFace(faces);
  let split = 0;
  let covered = 0;
  for (const [a, b] of edgesOver(random, faces, 1500)) {
    const got = splitHidden(a, b, index);
    expect(got).toEqual(splitHidden(a, b, every));
    if (got.visible.length > 0 && got.hidden.length > 0) split += 1;
    if (got.visible.length === 0) covered += 1;
  }
  // The edges really were cut and covered: the comparison isn't over empty answers.
  expect(split).toBeGreaterThan(200);
  expect(covered).toBeGreaterThan(100);
});

test("a face added after a lookup counts in the next one", () => {
  const index = new FaceIndex();
  const a = { u: 0, v: 0, near: 0 };
  const b = { u: 100, v: 0, near: 0 };
  expect(splitHidden(a, b, index).visible).toHaveLength(1);
  index.add(face(1, 50, 0, 500, 4, 0, 200));
  expect(splitHidden(a, b, index).visible).toHaveLength(0);
});

test("an edge looks at the faces near it, however far the drawing reaches", () => {
  const random = rng(11);
  const faces = site(random, 20_000);
  const index = new Counting();
  for (const f of faces) index.add(f);
  // Short edges, as nearly all are.
  const edges = edgesOver(random, faces, 2000).filter(([a, b]) => Math.hypot(b.u - a.u, b.v - a.v) < 6000);
  for (const [a, b] of edges) splitHidden(a, b, index);
  expect(edges.length).toBeGreaterThan(1500);
  // A cluster holds 40 faces, one in five hundred of the drawing.
  expect(index.visited / edges.length).toBeLessThan(40);
});
