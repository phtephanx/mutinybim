/**
 * @jest-environment node
 *
 * Clash reads a mounted part where its mount puts it. A diffuser is drawn
 * face down with its body above the insertion point; turned over, the body
 * hangs below it, and on its side it stands up beside it. Fails before the
 * fix: the clash box and pieces were taken from the part as drawn, so a duct
 * through a turned-over part was missed and a duct through the empty space
 * where it would have been as drawn was reported. And a prism stood on its
 * side is still a prism, not its box.
 */
import { builtinPartType, withUpgradePolicy, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { DIFFUSER, FT, IN, Model, rulesFired, SUPPLY } from "./fixtures";

const small = { shape: "rect", width: 6 * IN, height: 4 * IN } as const;

/** The diffuser at (20 ft, 20 ft), 5 ft up, with a duct running east-west through its place at `ductFt` above the level. */
function withDiffuser(mount: "turned_over" | "on_side" | undefined, ductFt: number): string[] {
  if (!DIFFUSER) throw new Error("starter library is missing the diffuser");
  const m = new Model();
  m.ok({ type: "place_part", partId: "d-1", typeId: DIFFUSER.id, partType: DIFFUSER.definition, levelId: "lvl-1", position: { x: 20 * FT, y: 20 * FT }, offsetMm: 5 * FT, mark: "D-1", ...(mount ? { mount } : {}) });
  m.duct("sa", SUPPLY, [[17, 20], [23, 20]], ductFt, small, "lvl-1");
  return (rulesFired(m.head, []).get("clash-hard") ?? []).filter((message) => /D-1/.test(message));
}

/** As drawn the body is the 150 mm above the insertion point; a 4 in. duct centred 3 in. either side sits wholly above or below it. */
const ABOVE = 5 + 3 / 12;
const BELOW = 5 - 3 / 12;
/** Above the body as drawn, inside the 24 in. face stood on its side. */
const HIGH = 5 + 9 / 12;

describe("mounted-part-clash", () => {
  it("as drawn, the body is above the insertion point", () => {
    expect(withDiffuser(undefined, ABOVE).length).toBeGreaterThan(0);
    expect(withDiffuser(undefined, BELOW)).toEqual([]);
    expect(withDiffuser(undefined, HIGH)).toEqual([]);
  });

  it("turned over, the body is below it", () => {
    expect(withDiffuser("turned_over", BELOW).length).toBeGreaterThan(0);
    expect(withDiffuser("turned_over", ABOVE)).toEqual([]);
  });

  it("on its side, the face stands up", () => {
    expect(withDiffuser("on_side", HIGH).length).toBeGreaterThan(0);
  });

  it("on its side, a prism stays a prism: nothing clashes in the empty half of its box", () => {
    if (!DIFFUSER) throw new Error("starter library is missing the diffuser");
    // A right-angled wedge 1000 mm a side, 100 mm thick. On its side, (x, y, z) -> (-z, y, x): it stands in x from -100 to 0,
    // and fills y + z <= 1000 there. A 2 in. duct along x at y = z = 900 is inside its box and well outside the wedge.
    const wedge: PartTypeDefinition = { ...DIFFUSER.definition, typeName: "Wedge", model: undefined, geometry: [{ kind: "extrusion", profile: [[0, 0], [1000, 0], [0, 1000]], z: 0, height: 100 }] };
    const at = (yzMm: number): string[] => {
      const m = new Model();
      m.ok({ type: "place_part", partId: "w-1", typeId: "wedge", partType: wedge, levelId: "lvl-1", position: { x: 20 * FT, y: 20 * FT }, mount: "on_side", mark: "W-1" });
      m.duct("sa", SUPPLY, [[19, 20 + yzMm / FT], [21, 20 + yzMm / FT]], yzMm / FT, { shape: "rect", width: 2 * IN, height: 2 * IN }, "lvl-1");
      return (rulesFired(m.head, []).get("clash-hard") ?? []).filter((message) => /W-1/.test(message));
    };
    expect(at(900)).toEqual([]);
    expect(at(200).length).toBeGreaterThan(0);
  });

  it("a concave profile: a duct into solid material clashes wherever it crosses, seam included; its notch is open, upright and on its side", () => {
    if (!DIFFUSER) throw new Error("starter library is missing the diffuser");
    // An L 1000 mm a side with 200 mm legs, 100 mm thick. Split into convex pieces, it has a seam inside solid material at
    // y = 200, and a 20 mm duct on that seam read as two 10 mm overlaps, under the 1/2 in. tolerance: a hard clash hidden.
    const ell: PartTypeDefinition = { ...DIFFUSER.definition, typeName: "Ell", model: undefined, geometry: [{ kind: "extrusion", profile: [[0, 0], [1000, 0], [1000, 200], [200, 200], [200, 1000], [0, 1000]], z: 0, height: 100 }] };
    const duct = { shape: "rect", width: 20, height: 20 } as const;
    const clashes = (mount: "on_side" | undefined, from: readonly [number, number], to: readonly [number, number], zMm: number): string[] => {
      const m = new Model();
      m.ok({ type: "place_part", partId: "l-1", typeId: "ell", partType: ell, levelId: "lvl-1", position: { x: 20 * FT, y: 20 * FT }, offsetMm: 0, mark: "L-1", ...(mount ? { mount } : {}) });
      m.duct("sa", SUPPLY, [[20 + from[0] / FT, 20 + from[1] / FT], [20 + to[0] / FT, 20 + to[1] / FT]], zMm / FT, duct, "lvl-1");
      return (rulesFired(m.head, []).get("clash-hard") ?? []).filter((message) => /L-1/.test(message));
    };
    for (const y of [180, 200, 220]) {
      // Upright, the L lies flat 0 to 100 mm up: a duct 50 mm up runs in along x and stops 150 mm into its left leg.
      expect(clashes(undefined, [-300, y], [150, y], 50).length).toBeGreaterThan(0);
      // On its side it stands in x from -100 to 0, the left leg z from 0 to 200: a duct along x crosses it at z = 100.
      expect(clashes("on_side", [-300, y], [300, y], 100).length).toBeGreaterThan(0);
    }
    // Split into convex pieces (as a slab's footprint is), a duct wholly in the notch is clear. On its side the L is
    // cut the same way; before, its hull filled the notch there and a duct in it read as a clash.
    expect(clashes(undefined, [300, 400], [900, 400], 50)).toEqual([]);
    expect(clashes("on_side", [-300, 400], [300, 400], 400)).toEqual([]);
  });

  it("before and after, a built-in part stood on its side: the sump pump's pit wall is its real thin wall, not its box", () => {
    const pump = builtinPartType("builtin:plumbing-sump-pump-federal-pump-c-2r-a-2-1a@1");
    if (!pump) throw new Error("the plumbing library is missing the Federal Pump sump pump");
    // Its pit is a cut-away wall 12 mm thick, 762 mm tall (an extrusion). On its side it lies along x from -762 to 0,
    // the wall's arc in y and z round the pump inside. Before, clash read each extrusion on its side as the convex hull of
    // its outline, and the 3D view, sections and exports as its box: the same part with its extrusions as either.
    const hullOf = (ring: readonly (readonly [number, number])[]): [number, number][] => {
      const pts = [...ring].map((q) => [Number(q[0]), Number(q[1])] as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
      const half = (list: [number, number][]) => list.reduce<[number, number][]>((h, q) => {
        while (h.length >= 2 && cross(h[h.length - 2]!, h[h.length - 1]!, q) <= 0) h.pop();
        return [...h, q];
      }, []);
      const lower = half(pts), upper = half([...pts].reverse());
      return [...lower.slice(0, -1), ...upper.slice(0, -1)];
    };
    const asHulls: PartTypeDefinition = { ...pump.definition, geometry: pump.definition.geometry.map((g) => (g.kind === "extrusion" ? { ...g, profile: hullOf(g.profile as readonly [number, number][]) } : g)) };
    const asBoxes: PartTypeDefinition = { ...pump.definition, geometry: pump.definition.geometry.map((g) => {
      if (g.kind !== "extrusion") return g;
      const xs = g.profile.map((q) => Number(q[0])), ys = g.profile.map((q) => Number(q[1]));
      const [z, h] = [Number(g.z), Number(g.height)];
      return { kind: "box" as const, center: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, z + h / 2], size: [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), h], ...(g.material ? { material: g.material } : {}) };
    }) };
    // Its connectors carry pumped stormwater, which an older server can't store: this test's model allows it.
    const clashes = (definition: PartTypeDefinition, yMm: number, zMm: number): string[] => withUpgradePolicy(() => true, () => {
      const m = new Model();
      m.ok({ type: "place_part", partId: "sp-1", typeId: "pump", partType: definition, levelId: "lvl-1", position: { x: 20 * FT, y: 20 * FT }, offsetMm: 1000, mount: "on_side", mark: "SP-1" });
      // A 2 in. duct along x inside the pit, from 700 mm to 450 mm back from the pump's base: clear of its lid and its motor.
      m.duct("sa", SUPPLY, [[20 - 700 / FT, 20 + yMm / FT], [20 - 450 / FT, 20 + yMm / FT]], (1000 + zMm) / FT, { shape: "rect", width: 2 * IN, height: 2 * IN }, "lvl-1");
      return (rulesFired(m.head, []).get("clash-hard") ?? []).filter((message) => /SP-1/.test(message));
    });
    // In the empty pit: before, inside the hull (and the box), a clash; now clear.
    expect(clashes(asHulls, 180, 0).length).toBeGreaterThan(0);
    expect(clashes(asBoxes, 180, 0).length).toBeGreaterThan(0);
    expect(clashes(pump.definition, 180, 0)).toEqual([]);
    // Through the pump's discharge riser, solid either way: still a clash.
    expect(clashes(asHulls, 0, 120).length).toBeGreaterThan(0);
    expect(clashes(asBoxes, 0, 120).length).toBeGreaterThan(0);
    expect(clashes(pump.definition, 0, 120).length).toBeGreaterThan(0);
  });
});
