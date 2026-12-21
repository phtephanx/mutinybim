/**
 * @jest-environment node
 *
 * G15: clash reads a modeled part's real solid (the mesh the screen and the
 * sheets draw, as convex pieces), not its feature boxes. A duct inside the
 * hollow of a rooftop unit's curb is clear; one through its casing clashes.
 * Fails on round 14: shapes.ts tested the curb's feature box, which is solid
 * all the way across, so the duct in the hollow was a hard clash.
 */
import { MeshCache } from "@permitzip/bim-geometry";
import { exampleFoldingLeaves, exampleRooftopUnit, setPartMeshProvider, withUpgradePolicy, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { LintEngine, inspectClashDecision, mergeProposalChecksAsync } from "../src";
import { clearanceRules } from "../src/rules/packs/spatial";
import { config, FT, IN, Model, rulesFired, SUPPLY } from "./fixtures";

let mesh: MeshCache;
beforeAll(async () => {
  mesh = new MeshCache(await nodeManifoldEngine());
  setPartMeshProvider(mesh);
});
afterAll(() => setPartMeshProvider(null));

function withUnit(): Model {
  const m = new Model();
  m.ok({ type: "place_part", partId: "rtu-1", typeId: "g15-rtu", partType: exampleRooftopUnit(), levelId: "lvl-roof", position: { x: 20 * FT, y: 20 * FT }, mark: "RTU-1" });
  return m;
}

const small = { shape: "rect", width: 6 * IN, height: 4 * IN } as const;

describe("g15-clash-reads-mesh", () => {
  it("a duct inside the curb's hollow, under the unit, is clear", () => {
    const m = withUnit();
    // The curb is 14 in tall with 2 in walls around a 1.8 m x 1.0 m opening; the duct runs 0.6 m along its middle, 6 in up.
    m.duct("sa", SUPPLY, [[20 - 300 / FT, 20], [20 + 300 / FT, 20]], (6 * IN) / FT, small, "lvl-roof");
    const fired = rulesFired(m.head, []);
    expect(fired.get("clash-hard") ?? []).toEqual([]);
  });

  it("the same duct through the casing above still clashes", () => {
    const m = withUnit();
    m.duct("sa", SUPPLY, [[20 - 300 / FT, 20], [20 + 300 / FT, 20]], ((14 + 20) * IN) / FT, small, "lvl-roof");
    const engine = new LintEngine();
    const hard = () => {
      engine.build(m.head);
      return engine.check({ config: config() }).find(f => f.rule === "clash-hard");
    };
    expect(hard()?.message).toContain("mesh hulls");
    setPartMeshProvider(null);
    try {
      expect(hard()?.message).toContain("feature boxes");
    } finally {
      setPartMeshProvider(mesh);
    }
  });
});

it("keeps a possible travel contact when the modeled obstacle's solid cannot be read", () => {
  const m = new Model();
  withUpgradePolicy(() => true, () => m.ok({
    type: "place_part", partId: "door", typeId: "folding-door", partType: exampleFoldingLeaves(),
    levelId: "lvl-1", position: { x: 10_000, y: 10_000 }, mark: "FD-1",
  }));
  m.ok({
    type: "place_part", partId: "rtu", typeId: "g15-rtu", partType: exampleRooftopUnit(),
    levelId: "lvl-1", position: { x: 10_350, y: 10_550 }, mark: "RTU-1",
  });
  const engine = new LintEngine(clearanceRules);
  engine.build(m.head);
  const read = jest.spyOn(mesh, "pieces").mockImplementationOnce(() => {
    throw new Error("The obstacle mesh is unavailable");
  });
  try {
    const hits = engine.check({ config: config() }).filter((f) => f.subject === "door/travel.swept");
    expect(read).toHaveBeenCalledTimes(1);
    expect(hits).toEqual([expect.objectContaining({
      severity: "warning",
      elementIds: ["door", "rtu"],
      message: expect.stringMatching(/possible contact.*RTU-1/i),
    })]);
  } finally {
    read.mockRestore();
  }
});

// The float32 mesh rounds a local station just above 2^22 mm down by 0.2 mm.
// Keep both parts on the same level and move only the tapered seat.
it.each([[0, "clash-soft"], [-0.05, "clash-soft"], [7, "clash-hard"], [-60, null]] as const)(
  "review and live clash checks agree at a seat offset of %s mm",
  async (offsetMm, expected) => {
    const base = 2 ** 22 + 0.2;
    const unit = exampleRooftopUnit();
    const model = unit.model!;
    if ("schema" in model) throw new Error("Expected the sketch example");
    const raised: PartTypeDefinition = {
      ...unit,
      model: {
        ...model,
        features: model.features.map(f => {
          if (f.kind !== "extrude") return f;
          if (f.id === "body") return { ...f, start: base + 350, end: base + 1300 };
          if (f.id === "curb_ring") return { ...f, start: base, end: base + 350 };
          return f;
        }),
      },
    };
    const seat: PartTypeDefinition = {
      // The seat is a support. Inheriting the unit category models a second rooftop unit.
      ...unit, typeName: "Taper", category: "generic", model: undefined, connectors: [],
      geometry: [{ kind: "oriented_extrusion", axis: [1, 0, 0], profile: [[-635, base], [635, base - 42], [635, base]], z: -1143, height: 35 }],
    };
    const m = new Model();
    const position = { x: 20 * FT, y: 20 * FT };
    withUpgradePolicy(() => true, () => {
      m.ok({ type: "place_part", partId: "unit", typeId: "raised", partType: raised, levelId: "lvl-roof", position, mark: "Unit" });
      m.ok({ type: "place_part", partId: "seat", typeId: "taper", partType: seat, levelId: "lvl-roof", position, offsetMm, mark: "Seat" });
    });
    for (const provider of [null, mesh]) {
      setPartMeshProvider(provider);
      try {
        const check = await mergeProposalChecksAsync(m.head, ["unit", "seat"]);
        expect(check.top.map(f => f.rule)).toEqual(expected ? [expected] : []);
        const engine = new LintEngine();
        engine.build(m.head);
        const hits = engine.check({ config: config() }).filter(f => f.rule.startsWith("clash-"));
        expect(hits.map(f => f.rule)).toEqual(expected ? [expected] : []);
        const inspection = inspectClashDecision(m.head, {
          sequence: 0, commandId: "inspect-seat", actor: "reviewer", subjectId: "seat", obstacleId: "unit",
        });
        // A hard-clash inspection only certifies positive separation, never face contact.
        if (offsetMm === 0) await expect(inspection).rejects.toThrow(/separation/);
        else await expect(inspection).resolves.toMatchObject({ decision: { verdict: offsetMm > 0 ? "blocked" : "clear" } });
        if (expected) expect(hits[0]!.message).toContain(provider ? "mesh hulls" : "feature boxes");
      } finally {
        setPartMeshProvider(mesh);
      }
    }
  },
);

// The hood extends 450 mm down from a connector 280 mm above the base.
// The obstacle is 80 mm below the base, outside the bare housing's search range.
it.each(["primitive", "prism", "mesh"])("clashes follow the resolved intake on a %s housing", async kind => {
  const unit = exampleRooftopUnit();
  const model = unit.model!;
  if ("schema" in model) throw new Error("Expected the sketch example");
  const housing: PartTypeDefinition = {
    ...unit,
    model: kind === "mesh" ? model : kind === "prism" ? { ...model, features: model.features.filter(f => f.id === "body") } : undefined,
    geometry: kind === "primitive" ? [{ kind: "box", center: [0, 0, 500], size: [1200, 1200, 1000] }] : [],
    connectors: [{
      id: "outside", label: "Outside air", domain: "duct", systemKind: "outside_air", shape: "rect",
      position: [0, 0, 280], direction: [0, 0, -1], widthAxis: [1, 0, 0], width: 600, height: 400,
      intake: "hood", flowDirection: "in",
    }],
  };
  const obstacle: PartTypeDefinition = {
    ...unit, model: undefined, typeName: "Plate", connectors: [],
    geometry: [{ kind: "box", center: [0, 0, -100], size: [100, 100, 40] }],
  };
  const m = new Model();
  const position = { x: 20 * FT, y: 20 * FT };
  m.ok({ type: "place_part", partId: "unit", typeId: "housing", partType: housing, levelId: "lvl-roof", position, mark: "Unit" });
  m.ok({ type: "place_part", partId: "plate", typeId: "plate-type", partType: obstacle, levelId: "lvl-roof", position, mark: "Plate" });
  for (const intake of [undefined, "none", "louver", "hood"] as const) {
    if (intake) m.ok({ type: "set_parameters", id: "unit", scope: "instance", intakes: { outside: intake } });
    for (const provider of [null, mesh]) {
      setPartMeshProvider(provider);
      try {
        const check = await mergeProposalChecksAsync(m.head, ["unit", "plate"]);
        expect(check.top.filter(f => f.rule.startsWith("clash-")).map(f => f.rule)).toEqual(
          !intake || intake === "hood" ? ["clash-hard"] : [],
        );
        const { decision } = await inspectClashDecision(m.head, {
          sequence: 0, commandId: "inspect-intake", actor: "reviewer", subjectId: "unit", obstacleId: "plate",
        });
        expect(decision.verdict).toBe(!intake || intake === "hood" ? "blocked" : "clear");
      } finally {
        setPartMeshProvider(mesh);
      }
    }
  }
});
