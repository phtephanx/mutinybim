/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { MeshCache } from "@permitzip/bim-geometry";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { convexPrismMesh } from "../src/drawing/prism-mesh";
import { singleLoftPrism } from "../src/part-model/engine";
import { exampleFloorDrain, partClashPrisms, partMesh, setPartMeshProvider, type PartTypeDefinition, type Sketch } from "../src";

/**
 * A translated loft is described twice: by the two matched end rings the
 * kernel proves without a mesh provider (clash, and drawing before the
 * provider loads), and by the solid engine's mesh. Both pair the sections
 * corner to corner, so they are the same prism.
 */

/** A 12-sided bar from the origin to a section 6 m along x, moved 6 m across and 600 mm up. */
function offsetLoft(): PartTypeDefinition {
  const sketch = (id: string, plane: string, u: number): Sketch => ({
    id, name: id, plane,
    points: [{ id: "center", u, v: u / 10 }],
    entities: [{ id: "circle", kind: "circle", center: "center", radius: 10 }],
    constraints: [{ kind: "fix", point: "center", u, v: u / 10 }],
  });
  return {
    ...exampleFloorDrain(),
    model: {
      schema: 2, id: "offset", planDisplay: "model", symbols: [], types: [],
      referencePlanes: [{ id: "end", name: "End", axis: "x", offset: 6000 }],
      sketches: [sketch("a", "center_lr", 0), sketch("b", "end", 6000)],
      profiles: ["a", "b"].map((id) => ({ id, name: id, sketch: id, outer: { edges: ["circle"] } })),
      features: [{ kind: "loft", id: "bar", name: "Bar", operation: "join", profiles: ["a", "b"] }],
    },
  };
}

type P3 = readonly [number, number, number];
const key = (p: P3) => p.map((v) => (Math.round(v * 100) / 100 + 0).toFixed(2)).join(",");

function volume(positions: ArrayLike<number>, indices: ArrayLike<number>): number {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const p = (k: number): P3 => {
      const i = (indices[t + k] ?? 0) * 3;
      return [positions[i] ?? 0, positions[i + 1] ?? 0, positions[i + 2] ?? 0];
    };
    const [a, b, c] = [p(0), p(1), p(2)];
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

afterEach(() => setPartMeshProvider(null));

it("meshes a translated loft as the prism its two proven end rings describe", async () => {
  const def = offsetLoft();
  const prism = singleLoftPrism(def, {});
  expect(prism).not.toBeNull();
  const [a, b] = prism!;
  expect(partClashPrisms(def)).toEqual([prism]);

  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  const mesh = partMesh(def);
  // The mesh's corners are the rings' corners and no others.
  const corners = new Set<string>();
  for (let i = 0; i < mesh.positions.length; i += 3) corners.add(key([mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!]));
  expect([...corners].sort()).toEqual([...a, ...b].map(key).sort());

  // Every side triangle lies on one face of the prism: between corner i and i + 1 of both rings.
  const n = a.length;
  const index = new Map([...a.map((p, i) => [key(p), i] as const), ...b.map((p, i) => [key(p), i] as const)]);
  let sides = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const pts = [0, 1, 2].map((k): P3 => {
      const i = mesh.indices[t + k]! * 3;
      return [mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!];
    });
    const xs = new Set(pts.map((p) => Math.round(p[0])));
    if (xs.size === 1) continue; // an end cap
    sides++;
    const at = [...new Set(pts.map((p) => index.get(key(p))!))].sort((x, y) => x - y);
    expect(at).toHaveLength(2);
    expect(at[1]! - at[0]! === 1 || (at[0] === 0 && at[1] === n - 1)).toBe(true);
  }
  expect(sides).toBe(2 * n);

  // The same solid as the one drawn from the rings before a provider loads.
  const drawn = convexPrismMesh(prism!);
  const expected = Math.abs(volume(drawn.positions, drawn.indices));
  expect(volume(mesh.positions, mesh.indices) / expected).toBeCloseTo(1, 4);
});
