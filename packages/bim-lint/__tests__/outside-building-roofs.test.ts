/**
 * @jest-environment node
 *
 * `outside-building` measured the footprint from slabs (and rooms) only, so a
 * rooftop condenser standing on an add-on's roof (`architecture.roof`) was
 * "outside the modeled footprint, 103'-10" past the edge of slab" whenever the
 * only slabs on the Roof level were small shaft caps elsewhere. The lint now
 * reads our roofs and decks through their `kernel.surface_face` rows, the rows
 * `surfacesAt` reads, and decides what holds a part up with the same rule
 * (`faceHoldsUp`: a roof from its underside up).
 */
import { asElementId, HOST_VOID_POINT, surfacesAt, withUpgradePolicy, type BimElement } from "@permitzip/bim-kernel";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { lintEdit } from "../src";
import { config, engineFor, FT, IN, Model, ROOF_ELEVATION, rulesFired, SUPPLY } from "./fixtures";

const meta = { version: 0, authoredRev: {} };
const rect = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0 * FT, y: y0 * FT },
  { x: x1 * FT, y: y0 * FT },
  { x: x1 * FT, y: y1 * FT },
  { x: x0 * FT, y: y1 * FT },
];

/** A small slab on the Roof level, far from the wing: a shaft cap. */
const shaftCap = (id: string, x: number) =>
  ({ ...meta, id: asElementId(id), kind: "slab", outline: rect(x, 0, x + 5, 5), thickness: 200, partition: { level: "ROOF", zone: "Z1", discipline: "architecture" } }) as BimElement;

/** A 60 x 40 ft wing roofed on the Roof level, and one shaft cap 90 ft east of it. */
function roofWing(values: Record<string, string | number | boolean> = {}): Model {
  const m = new Model();
  // Every peer reads drawn elements (the fixture's model server is current).
  withUpgradePolicy(() => true, () => m.ok({ type: "create_element", kind: "architecture.roof", elementId: "roof-wing", levelId: "lvl-roof", placement: { kind: "area", outline: rect(0, 0, 60, 40) }, size: { thicknessMm: Math.round(10 * IN) }, values }));
  m.put(shaftCap("cap-1", 150));
  return m;
}

const fired = (m: Model, rule: string) => rulesFired(m.head, []).get(rule) ?? [];

describe("routed services at a native roof", () => {
  it("reports a duct through the roof but leaves equipment seated on it alone", () => {
    const m = roofWing();
    m.placeRtu("cu", { x: 50 * FT, y: 30 * FT });
    const engine = engineFor(m.head);
    const before = m.head;
    const changedIds = m.duct("sa", SUPPLY, [[5, 20], [40, 20]], 0.4, undefined, "lvl-roof");
    const options = { config: config({ ruleset: "issue" }), onlyRules: ["clash-hard", "clash-soft"] };
    const result = lintEdit(engine, { before, after: m.head, changedIds, options, budgetMs: Infinity });
    expect(result.new).toHaveLength(1);
    expect(result.new[0]?.rule).toBe("clash-hard");
    expect(result.new[0]?.ids).toEqual(expect.arrayContaining(["sa-s1", "roof-wing"]));
    expect(engine.check(options)).toHaveLength(1);
    expect(engine.check(options)).toEqual(engineFor(m.head).check(options));
  });

  it("allows a riser to end at a rooftop unit but still checks a gap or a penetration", () => {
    const atUnit = (offsetMm: number, moved = false) => {
      const m = roofWing();
      m.placeRtu("rtu", { x: 20 * FT, y: 20 * FT }, offsetMm);
      withUpgradePolicy(() => true, () => m.ok({
        type: "route_run", idPrefix: "sa", levelId: "lvl-roof", domain: "duct", system: SUPPLY,
        size: { shape: "rect", width: 24 * IN, height: 12 * IN }, elevationMm: -4 * FT,
        from: { kind: "part", partId: "rtu", connectorId: "supply" },
        points: [{ x: 20 * FT - 400, y: 20 * FT }, { x: 30 * FT, y: 20 * FT }],
      }));
      // A stale link after moving equipment does not make a hole in the roof.
      const unit = m.head.elements.rtu;
      if (unit?.kind !== "part") throw new Error("Missing rooftop unit");
      if (moved) m.put({ ...unit, position: { ...unit.position, x: unit.position.x + 2 * FT } });
      return engineFor(m.head).check({ config: config(), onlyRules: ["clash-hard", "clash-soft"] })
        .filter(f => f.elementIds.includes("roof-wing")).map(f => f.rule);
    };
    expect(atUnit(0)).toEqual([]);
    expect(atUnit(0, true)).toEqual(["clash-soft"]);
    expect(atUnit(-IN)).toEqual(["clash-soft"]);
    expect(atUnit(4 * IN)).toEqual(["clash-hard"]);
  });

  it("checks the sloping material, not the whole box under the ridge", () => {
    const shed = () => roofWing({ "architecture.roof_form": "shed", "architecture.slope_rise": 1 / 12, "architecture.slope_direction_deg": 0 });
    // The underside rises from 0 to 5 ft. Both runs are inside the roof's bounding box.
    const crossing = shed();
    crossing.duct("sa", SUPPLY, [[5, 20], [50, 20]], 2, undefined, "lvl-roof");
    expect(fired(crossing, "clash-hard")).toHaveLength(1);
    const below = shed();
    below.duct("sa", SUPPLY, [[42, 20], [50, 20]], 2, undefined, "lvl-roof");
    expect(fired(below, "clash-hard")).toEqual([]);
    expect(fired(below, "clash-soft")).toEqual([]);
  });

  const hatch = definePack({ id: "zz", name: "Roof hatch", version: "1.0.0", kernel: "^" + PACK_CONTRACT_VERSION }, [
    contribute(HOST_VOID_POINT, [{
      kind: "zz.hatch", label: "Hatch", hostKinds: ["architecture.roof"],
      voidOf: (el, host) => ({ elementId: el.id, hostId: host.id, role: "open", profile: rect(4, 18, 10, 22) }),
    }]),
  ]);

  it("leaves the opening clear and catches a duct clipping its rim", () => {
    withPackSet(PackSet.create([hatch]), () => {
      const through = (end: number) => {
        const m = roofWing();
        m.put({ ...meta, id: "hatch", kind: "zz.hatch", hostId: "roof-wing" } as unknown as BimElement);
        m.duct("sa", SUPPLY, [[5, 20], [end, 20]], 0.4, undefined, "lvl-roof");
        return fired(m, "clash-hard");
      };
      expect(through(9)).toEqual([]);
      expect(through(11)).toHaveLength(1);
    });
  });

  it("updates cached clashes when only the hosted roof cut changes", () => {
    withPackSet(PackSet.create([hatch]), () => {
      const m = roofWing();
      m.duct("sa", SUPPLY, [[5, 20], [9, 20]], 0.4, undefined, "lvl-roof");
      const engine = engineFor(m.head);
      const before = m.head;
      const options = { config: config({ ruleset: "issue" }), onlyRules: ["clash-hard"] };
      expect(engine.check(options)).toHaveLength(1);
      m.put({ ...meta, id: "hatch", kind: "zz.hatch", hostId: "roof-wing" } as unknown as BimElement);
      const opened = lintEdit(engine, { before, after: m.head, changedIds: ["hatch"], options, budgetMs: Infinity });
      expect(engineFor(m.head).check(options)).toEqual([]);
      expect(opened.resolved).toHaveLength(1);
      expect(engine.check(options)).toEqual([]);
      const closed = lintEdit(engine, { before: m.head, after: before, changedIds: ["hatch"], options, budgetMs: Infinity });
      expect(closed.new).toHaveLength(1);
      expect(engine.check(options)).toEqual(engineFor(before).check(options));
    });
  });

  it("measures the bend around a roof corner even with both elbow ports at one point", () => {
    // Both straight legs stay two inches away from the southeast roof corner.
    // A 40" radius swings the 20" duct into that corner. A matching bend
    // with each leg a foot farther out misses it entirely.
    const around = (offsetFt: number, layer?: "wrap" | "liner") => {
      const m = roofWing();
      const east = 60 + offsetFt;
      m.duct("sa", SUPPLY, [[40, -offsetFt], [east, -offsetFt], [east, 15]], 0.4, undefined, "lvl-roof");
      const elbow = m.head.elements["sa-f1"];
      if (elbow?.kind !== "run_fitting") throw new Error("Missing elbow");
      expect(elbow.ports.every(port => port.position.x === elbow.position.x && port.position.y === elbow.position.y)).toBe(true);
      m.put({
        ...elbow, params: { ...elbow.params, r_over_w: 2 },
        ...(layer ? { insulation: { kind: layer, thicknessMm: 2 * IN } } : {}),
      });
      return engineFor(m.head).check({ config: config(), onlyRules: ["clash-hard"] });
    };
    expect(around(1)).toMatchObject([{ elementIds: expect.arrayContaining(["sa-f1", "roof-wing"]) }]);
    expect(around(2)).toEqual([]);
    // The bare elbow clears this corner by about an inch. Only an outside wrap reaches it.
    expect(around(19.5 / 12)).toEqual([]);
    expect(around(19.5 / 12, "liner")).toEqual([]);
    expect(around(19.5 / 12, "wrap")).toMatchObject([{ elementIds: expect.arrayContaining(["sa-f1", "roof-wing"]) }]);
  });

  it("checks plumb copper, electrical raceways and duct taps against the roof", () => {
    const m = roofWing();
    withUpgradePolicy(() => true, () => {
      m.ok({
        type: "route_run", idPrefix: "cw", levelId: "lvl-roof", domain: "pipe",
        size: { shape: "pipe", material: "copper", nominalMm: IN },
        system: { id: "cold", kind: "domestic_cold_water", name: "Cold" },
        elevationMm: -3 * FT, points: [{ x: 5 * FT, y: 5 * FT, elevationMm: 3 * FT }],
      });
      m.ok({
        type: "route_run", idPrefix: "emt", levelId: "lvl-roof", domain: "conduit",
        size: { shape: "conduit", tradeSizeMm: 2.5 * IN, conduitType: "emt" },
        system: { id: "power", kind: "power", name: "Power" },
        elevationMm: 4 * IN, points: [{ x: 10 * FT, y: 10 * FT }, { x: 25 * FT, y: 10 * FT }],
      });
      m.duct("sa", SUPPLY, [[25, 10], [25, 35]], 1, undefined, "lvl-roof");
      m.ok({
        type: "route_run", idPrefix: "boot", levelId: "lvl-roof", domain: "duct", system: SUPPLY,
        size: { shape: "rect", width: 12 * IN, height: 8 * IN }, elevationMm: -FT,
        from: { kind: "run_branch", segmentId: "sa-s1", face: "bottom" },
        points: [{ x: 25 * FT, y: 20 * FT }, { x: 25 * FT, y: 20 * FT, elevationMm: -4 * FT }],
      });
    });
    const tap = Object.values(m.head.elements).find(el => el.kind === "run_fitting" && el.fittingType === "tap");
    expect(tap).toBeDefined();
    const checks = engineFor(m.head).check({ config: config(), onlyRules: ["clash-hard"] });
    const ids = checks.filter(f => f.elementIds.includes("roof-wing")).flatMap(f => f.elementIds);
    expect(ids).toEqual(expect.arrayContaining(["cw-s2", "emt-s1", tap?.id]));
  });

  it("checks the structural clearance under the roof and ignores a clear run above", () => {
    const near = roofWing();
    // A 12 inch deep duct with 1.5 inches clear to the underside.
    near.duct("sa", SUPPLY, [[5, 20], [40, 20]], -7.5 / 12, undefined, "lvl-roof");
    expect(fired(near, "clash-hard")).toEqual([]);
    expect(fired(near, "clash-soft")).toHaveLength(1);
    const above = roofWing();
    above.duct("sa", SUPPLY, [[5, 20], [40, 20]], 3, undefined, "lvl-roof");
    expect(fired(above, "clash-hard")).toEqual([]);
    expect(fired(above, "clash-soft")).toEqual([]);
  });
});

describe("outside-building reads our roofs (rooftop equipment over an add-on's roof)", () => {
  it("a condenser on the Roof level over the wing's roof is inside, and stands on it", () => {
    const m = roofWing();
    m.placeRtu("cu-1", { x: 40 * FT, y: 20 * FT });
    expect(fired(m, "outside-building")).toEqual([]);
    // Set on the roof's own level datum, it is in the roof's thickness: on the roof, not floating and not buried.
    expect(fired(m, "floating-equipment")).toEqual([]);
    expect(fired(m, "buried-equipment")).toEqual([]);
  });

  it("near miss: a condenser beyond every roof and slab is still outside, measured from the roof's edge", () => {
    const m = roofWing();
    m.placeRtu("cu-2", { x: 100 * FT, y: 20 * FT });
    expect(fired(m, "outside-building")).toEqual([`CU-2 is outside the modeled footprint, 40'-0" past the edge of roof roof-wing`]);
  });

  it("reads a sloped roof's faces under the point: a unit set on the high side of a shed roof is inside and not floating", () => {
    const m = roofWing({ "architecture.roof_form": "shed", "architecture.slope_rise": 1 / 12, "architecture.slope_direction_deg": 0 });
    // The roof's underside rises 1 in 12 eastward from its level: 3'-4" up at x = 40 ft. The unit sits on that underside.
    m.placeRtu("cu-3", { x: 40 * FT, y: 20 * FT }, Math.round((40 / 12) * FT));
    expect(fired(m, "outside-building")).toEqual([]);
    expect(fired(m, "floating-equipment")).toEqual([]);
    // Two feet above the roof's top there, it floats above the roof.
    const lifted = roofWing({ "architecture.roof_form": "shed", "architecture.slope_rise": 1 / 12, "architecture.slope_direction_deg": 0 });
    lifted.placeRtu("cu-4", { x: 40 * FT, y: 20 * FT }, Math.round((40 / 12) * FT + 10 * IN + 2 * FT));
    expect(fired(lifted, "floating-equipment")[0]).toMatch(/^CU-4 floats 2'-0" above roof roof-wing/);
  });

  it("over the building's floors with no roof drawn, a rooftop unit is inside the footprint", () => {
    const m = new Model();
    m.put({ ...meta, id: asElementId("slab-l1"), kind: "slab", outline: rect(0, 0, 60, 40), thickness: 150, partition: { level: "Level 1", zone: "Z1", discipline: "architecture" } } as BimElement);
    m.put(shaftCap("cap-1", 150));
    m.placeRtu("cu-5", { x: 40 * FT, y: 20 * FT });
    expect(fired(m, "outside-building")).toEqual([]);
  });

  it("a warm index re-reads the roof when its level moves", () => {
    const m = roofWing();
    m.placeRtu("cu-6", { x: 40 * FT, y: 20 * FT });
    const engine = engineFor(m.head, []);
    const before = m.head;
    const changedIds = m.ok({ type: "update_level", levelId: "lvl-roof", elevationMm: ROOF_ELEVATION + 2 * FT });
    const options = { config: config({ ruleset: "issue" }), onlyRules: ["outside-building", "floating-equipment", "buried-equipment"] };
    lintEdit(engine, { before, after: m.head, changedIds, options, budgetMs: Infinity });
    expect(engine.check(options)).toEqual([]);
    expect(engine.check(options)).toEqual(engineFor(m.head, []).check(options));
  });
});

describe("surfacesAt finds the roof a unit stands on (one rule with the lint)", () => {
  it("a unit set on its roof's level datum stands on the roof: the floor is the roof's top", () => {
    const m = roofWing();
    m.placeRtu("cu-1", { x: 40 * FT, y: 20 * FT });
    const r = surfacesAt(m.head, { elementId: asElementId("cu-1") });
    if (!r.ok) throw new Error(r.reason);
    expect(r.floor).toMatchObject({ elevationMm: ROOF_ELEVATION + Math.round(10 * IN), source: { kind: "element", id: "roof-wing", elementKind: "architecture.roof" } });
    expect(r.roof).toMatchObject({ elevationMm: ROOF_ELEVATION + Math.round(10 * IN), aboveFloorMm: 0, source: { id: "roof-wing" } });
  });

  it("near miss: a point below the roof's underside still has the roof over it", () => {
    const m = roofWing();
    const r = surfacesAt(m.head, { point: { x: 40 * FT, y: 20 * FT }, levelId: asElementId("lvl-1") });
    if (!r.ok) throw new Error(r.reason);
    expect(r.floor?.source.kind).toBe("level");
    expect(r.roof).toMatchObject({ elevationMm: ROOF_ELEVATION, source: { id: "roof-wing" } });
  });
});
