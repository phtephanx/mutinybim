/** @jest-environment node */
import { withUpgradePolicy, type Command } from "@permitzip/bim-kernel";
import { config, engineFor, FT, IN, Model, SUPPLY } from "./fixtures";

function span(seat: number, raceway = true) {
  const m = new Model();
  const z = 8 * FT;
  m.ok({
    type: "place_part", partId: "rack", typeId: "channel", levelId: "lvl-1", mark: "R",
    position: { x: 5 * FT, y: 0 }, offsetMm: z - seat, partType: {
      familyName: "Support", typeName: "Short channel", category: "generic", typeParams: [], typeValues: {},
      instanceParams: [], connectors: [], geometry: [{ kind: "box", center: [0, 0, -20], size: [41, 400, 40] }],
      symbol: [{ kind: "rect", center: [0, 0], size: [41, 400] }], tagFields: ["mark"],
      source: { kind: "builtin", libraryVersion: "test" },
    },
  });
  if (raceway) withUpgradePolicy(() => true, () => m.ok({
    type: "route_run", idPrefix: "run", levelId: "lvl-1", domain: "conduit",
    system: { id: "sys", kind: "power", name: "Power" },
    size: { shape: "conduit", tradeSizeMm: 2.5 * IN, conduitType: "emt" },
    elevationMm: z, points: [{ x: 0, y: 0 }, { x: 10 * FT, y: 0 }],
  }));
  else m.duct("run", SUPPLY, [[0, 0], [10, 0]], 8, { shape: "rect", width: 200, height: 100 });
  return m;
}

const assign = (segmentId: string | null = "run-s1"): Command => ({ type: "set_run_support", partId: "rack", segmentId });
function clashes(m: Model) {
  return engineFor(m.head).check({ config: config() }).filter(f => f.rule.startsWith("clash-") && f.elementIds.includes("rack"));
}

it("tests steel against standard outside diameter, not the smaller nominal diameter", () => {
  // 2.875 in OD. At 35 mm from the axis the saddle intersects by 1.51 mm.
  expect(clashes(span(35))).toMatchObject([{ rule: "clash-hard" }]);
});
it("qualifies only the indicated host at the seat and restores the warning when cleared", () => {
  const m = span(37);
  expect(clashes(m)).toMatchObject([{ rule: "clash-soft" }]);
  expect(m.ok(assign())).toEqual(["rack"]);
  expect(clashes(m)).toEqual([]);
  m.duct("other", SUPPLY, [[0, 0.55], [10, 0.55]], 8, { shape: "rect", width: 24, height: 72 });
  expect(clashes(m)).toMatchObject([{ rule: "clash-soft", elementIds: expect.arrayContaining(["other-s1"]) }]);
  m.ok(assign(null));
  expect(clashes(m)).toHaveLength(2);
});
it("leaves overlap and a separated saddle visible, and accepts a second trade", () => {
  const penetration = span(35), floating = span(44), duct = span(50, false);
  for (const m of [penetration, floating, duct]) m.ok(assign());
  expect(clashes(penetration)).toMatchObject([{ rule: "clash-hard" }]);
  expect(clashes(floating)).toMatchObject([{ rule: "clash-soft" }]);
  expect(clashes(duct)).toEqual([]);
});
it("refuses a dangling reference, a non-segment and equipment with ports without writing", () => {
  const m = span(37);
  m.placeDiffuser("diff", { x: 0, y: 0 });
  const before = m.head;
  expect(typeof m.try(assign("missing"))).toBe("string");
  expect(typeof m.try(assign("rack"))).toBe("string");
  expect(m.try({ type: "set_run_support", partId: "diff", segmentId: "run-s1" })).toMatch(/connectors/);
  expect(m.head).toBe(before);
});

it("does not inherit the exception on a loose copy, and remaps a copied assembly", () => {
  const m = span(50, false);
  m.ok(assign());
  m.ok({ type: "copy_elements", ids: ["rack"], newIds: ["loose"], delta: { x: 400, y: 0 } });
  expect(m.head.elements["loose"]).not.toHaveProperty("supportedRunId");
  m.ok({ type: "copy_to_levels", ids: ["rack", "run-s1"], targets: [
    { levelId: "lvl-roof", idMap: { rack: "rack2", "run-s1": "other-s1" } },
  ] });
  expect(m.head.elements["rack2"]).toHaveProperty("supportedRunId", "other-s1");
});
