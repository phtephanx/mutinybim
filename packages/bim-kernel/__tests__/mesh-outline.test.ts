/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { meshPlanOutline as bySubpath } from "@permitzip/bim-kernel/mesh-outline";
import { simpleRingSignedAreaMm2 } from "../src/placement/area-holes";
import { MESH_OUTLINE_MAX_TRIANGLES, meshPlanOutline } from "../src/reference-geometry/mesh-outline";

type P = readonly [number, number];

/** A prism over one outer ring (no holes): a fan floor and ceiling, two triangles a side. Outward faces. */
function prism(ring: readonly P[], z0: number, z1: number, fan: readonly (readonly [number, number, number])[]): number[] {
  const out: number[] = [];
  const tri = (a: P, za: number, b: P, zb: number, c: P, zc: number) => out.push(a[0], a[1], za, b[0], b[1], zb, c[0], c[1], zc);
  for (const [i, j, k] of fan) {
    // Seen from above the ring is counter-clockwise: the ceiling keeps that order, the floor reverses it.
    tri(ring[i]!, z1, ring[j]!, z1, ring[k]!, z1);
    tri(ring[k]!, z0, ring[j]!, z0, ring[i]!, z0);
  }
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    tri(a, z0, b, z0, b, z1);
    tri(a, z0, b, z1, a, z1);
  }
  return out;
}

const L: readonly P[] = [[0, 0], [6000, 0], [6000, 3000], [3000, 3000], [3000, 6000], [0, 6000]];
const L_FAN = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]] as const;
const flat = (ring: readonly { x: number; y: number }[]) => ring.map((p) => [p.x, p.y]);

describe("the plan outline of a solid's faces", () => {
  it("reads an L-shaped room as its six corners, not its 6 m box", () => {
    const outline = meshPlanOutline(prism(L, 0, 3000, L_FAN));
    expect(outline).not.toBeNull();
    expect(outline!.areaMm2).toBe(27_000_000);
    expect(outline!.holes).toEqual([]);
    expect(outline!.outline).toHaveLength(6);
    expect(new Set(flat(outline!.outline).map(String))).toEqual(new Set(L.map(String)));
    // Counter-clockwise, and a ring the linked room reader accepts.
    expect(simpleRingSignedAreaMm2(outline!.outline)).toBe(27_000_000);
  });

  it("keeps a rectangle a rectangle and drops the corners a triangulation adds along an edge", () => {
    const ring: P[] = [[0, 0], [2000, 0], [4000, 0], [4000, 3000], [0, 3000]];
    const outline = meshPlanOutline(prism(ring, 0, 2700, [[0, 1, 4], [1, 2, 3], [1, 3, 4]]));
    expect(flat(outline!.outline).map(String).sort()).toEqual([[0, 0], [4000, 0], [4000, 3000], [0, 3000]].map(String).sort());
    expect(outline!.areaMm2).toBe(12_000_000);
  });

  it("is the same outline when the mesh is inside out, as a mirrored placement leaves it", () => {
    const mesh = prism(L, 0, 3000, L_FAN);
    const mirrored: number[] = [];
    for (let i = 0; i < mesh.length; i += 9) mirrored.push(...mesh.slice(i, i + 3), ...mesh.slice(i + 6, i + 9), ...mesh.slice(i + 3, i + 6));
    expect(meshPlanOutline(mirrored)!.areaMm2).toBe(27_000_000);
  });

  it("reads a ring of floor round a core as an outline and a hole", () => {
    // A 6 m square with a 2 m square core: eight floor triangles, two a side strip.
    const o: P[] = [[0, 0], [6000, 0], [6000, 6000], [0, 6000]], h: P[] = [[2000, 2000], [4000, 2000], [4000, 4000], [2000, 4000]];
    const mesh: number[] = [];
    for (let i = 0; i < 4; i++) {
      const a = o[i]!, b = o[(i + 1) % 4]!, c = h[(i + 1) % 4]!, d = h[i]!;
      // Floor faces look down: clockwise seen from above.
      mesh.push(a[0], a[1], 0, c[0], c[1], 0, b[0], b[1], 0, a[0], a[1], 0, d[0], d[1], 0, c[0], c[1], 0);
    }
    const outline = meshPlanOutline(mesh)!;
    expect(outline.areaMm2).toBe(32_000_000);
    expect(outline.holes).toHaveLength(1);
    expect(simpleRingSignedAreaMm2(outline.holes[0]!)).toBe(-4_000_000);
  });

  it("joins floor faces that meet part-way along an edge", () => {
    // Two floor pieces: the second's corner (2000, 0)-(2000, 3000) edge ends half-way up the first's side.
    const mesh = [
      0, 0, 0, 0, 3000, 0, 2000, 3000, 0, 0, 0, 0, 2000, 3000, 0, 2000, 0, 0,
      2000, 0, 0, 2000, 1500, 0, 4000, 1500, 0, 2000, 0, 0, 4000, 1500, 0, 4000, 0, 0,
    ];
    const outline = meshPlanOutline(mesh)!;
    expect(outline.areaMm2).toBe(9_000_000);
    expect(outline.outline).toHaveLength(6);
  });

  it("gives no outline rather than a wrong one", () => {
    expect(meshPlanOutline([])).toBeNull();
    expect(meshPlanOutline([0, 0, 0, 1, 1, 1])).toBeNull();
    // Only upright faces: nothing looks down or up.
    expect(meshPlanOutline([0, 0, 0, 1000, 0, 0, 1000, 0, 3000])).toBeNull();
    // A ledge under an overhang: the faces that look down overlap in plan, so they tile no one area.
    const floor = [0, 0, 0, 0, 4000, 0, 4000, 4000, 0, 0, 0, 0, 4000, 4000, 0, 4000, 0, 0];
    const ledge = [1000, 1000, 1500, 1000, 2000, 1500, 2000, 2000, 1500];
    expect(meshPlanOutline([...floor, ...ledge, ...floor.map((v, i) => (i % 3 === 2 ? 3000 : v)).reduce<number[]>((acc, _v, i, all) => {
      // The ceiling, wound the other way so it looks up.
      if (i % 9 === 0) acc.push(...all.slice(i, i + 3), ...all.slice(i + 6, i + 9), ...all.slice(i + 3, i + 6));
      return acc;
    }, []), 1000, 1000, 2500, 2000, 2000, 2500, 1000, 2000, 2500])).toBeNull();
    // Two rooms' worth of floor in one solid is not one outline.
    expect(meshPlanOutline([0, 0, 0, 0, 1000, 0, 1000, 0, 0, 5000, 0, 0, 5000, 1000, 0, 6000, 0, 0])).toBeNull();
    expect(meshPlanOutline(new Array((MESH_OUTLINE_MAX_TRIANGLES + 1) * 9).fill(0))).toBeNull();
    expect(meshPlanOutline([0, 0, 0, Number.NaN, 0, 0, 0, 1, 0])).toBeNull();
  });

  it("simplifies a round room to the corner budget and says what tolerance that took", () => {
    const n = 180, r = 5000;
    const ring: P[] = Array.from({ length: n }, (_, i) => [Math.round(r * Math.cos((2 * Math.PI * i) / n)), Math.round(r * Math.sin((2 * Math.PI * i) / n))] as const);
    const fan = Array.from({ length: n - 2 }, (_, i) => [0, i + 1, i + 2] as const);
    const tight = meshPlanOutline(prism(ring, 0, 3000, fan), { maxPoints: 64 })!;
    expect(tight.outline.length).toBeLessThanOrEqual(64);
    expect(tight.outline.length).toBeGreaterThan(16);
    expect(tight.toleranceMm).toBeGreaterThanOrEqual(5);
    // Dropping corners of a circle only loses area, and little of it.
    const exact = Math.PI * r * r;
    expect(tight.areaMm2).toBeLessThan(exact);
    expect(tight.areaMm2).toBeGreaterThan(exact * 0.99);
    expect(meshPlanOutline(prism(ring, 0, 3000, fan), { maxPoints: 3 })).toBeNull();
  });

  it("is reachable alone, so a host's reader process loads this file and nothing else of the kernel", () => {
    expect(bySubpath).toBe(meshPlanOutline);
  });
});
