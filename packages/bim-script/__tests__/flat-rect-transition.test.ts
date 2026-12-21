/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { MeshCache, type TriangleMesh } from "@permitzip/bim-geometry";
import { partMesh, partViewLinework, setPartMeshProvider, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { parts, units } from "../src";

/**
 * A transition between two rectangular openings of different proportions is
 * four flat pieces of sheet metal. The kit's `transition` and a `loft` of two
 * rectangles both come out that way: the solid's corners are the openings'
 * eight corners, and its drawings show its twelve edges and nothing more.
 */

const { mm } = units;
type P3 = [number, number, number];

function triangles(m: TriangleMesh): [P3, P3, P3][] {
  const p = (i: number): P3 => [m.positions[i * 3] ?? 0, m.positions[i * 3 + 1] ?? 0, m.positions[i * 3 + 2] ?? 0];
  const out: [P3, P3, P3][] = [];
  for (let t = 0; t < m.indices.length; t += 3) out.push([p(m.indices[t] ?? 0), p(m.indices[t + 1] ?? 0), p(m.indices[t + 2] ?? 0)]);
  return out;
}

const corners = (m: TriangleMesh): string[] => [...new Set(triangles(m).flat().map((p) => p.map((v) => Math.round(v * 100) / 100 + 0).join(",")))].sort();

/** The number of different planes the triangles off the two ends (constant in `axis`) lie in. */
function sidePlanes(m: TriangleMesh, axis: 0 | 2): number {
  const planes: { n: P3; d: number }[] = [];
  for (const [a, b, c] of triangles(m)) {
    if (Math.abs(a[axis] - b[axis]) < 1e-6 && Math.abs(a[axis] - c[axis]) < 1e-6) continue;
    const u: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: P3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const x: P3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...x);
    const n: P3 = [x[0] / l, x[1] / l, x[2] / l];
    const d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
    if (!planes.some((p) => p.n[0] * n[0] + p.n[1] * n[1] + p.n[2] * n[2] > 1 - 1.5e-8 && Math.abs(p.d - d) < 0.01)) planes.push({ n, d });
  }
  return planes.length;
}

const edgesDrawn = (def: PartTypeDefinition, view: "plan" | "front" | "side"): number => {
  const lw = partViewLinework(def, view);
  return new Set([...lw.visible, ...lw.hidden].map((s) => [[s.a.u, s.a.v], [s.b.u, s.b.v]].map((p) => p.map((v) => Math.round(v)).join(",")).sort().join(">"))).size;
};

beforeAll(async () => {
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
});
afterAll(() => setPartMeshProvider(null));

describe("a rectangular transition between openings of different proportions (kit)", () => {
  // 801 x 94 mm to 356 x 254 mm over 610 mm, the outlet 150 mm to one side.
  const def = parts.part("Transition", { type: "801x94-356x254", category: "duct_accessory" }).transition({ length: mm(610), fromWidth: mm(801), toWidth: mm(356), fromHeight: mm(94), toHeight: mm(254), offset: [mm(150), mm(0)] }).build();

  it("is a solid with the two openings' eight corners and four flat sides", () => {
    const m = partMesh(def);
    expect(corners(m)).toEqual(
      [
        [-305, -400.5, 80], [-305, 400.5, 80], [-305, 400.5, 174], [-305, -400.5, 174],
        [305, -28, 0], [305, 328, 0], [305, 328, 254], [305, -28, 254],
      ].map((p) => p.join(",")).sort(),
    );
    expect(m.triangleCount).toBe(12);
    expect(sidePlanes(m, 0)).toBe(4);
  });

  it("draws its twelve edges in the front view and no crease across a side", () => {
    // Front: both openings' outlines (8) and the four edges between matching corners.
    expect(edgesDrawn(def, "front")).toBe(12);
    // Plan and side: the top and bottom (or the two sides) fall on each other, a trapezoid each.
    expect(edgesDrawn(def, "plan")).toBe(4);
    expect(edgesDrawn(def, "side")).toBe(4);
  });

  it("is as flat built as a loft of two rectangles standing on plan", () => {
    const hood = parts.part("Hood", { type: "800x100-350x250", category: "generic" }).loft([
      { profile: parts.rect(mm(800), mm(100)), at: mm(0) },
      { profile: parts.rect(mm(350), mm(250), { center: [mm(120), mm(-60)] }), at: mm(500) },
    ]).build();
    const m = partMesh(hood);
    expect(corners(m)).toHaveLength(8);
    expect(m.triangleCount).toBe(12);
    expect(sidePlanes(m, 2)).toBe(4);
  });
});
