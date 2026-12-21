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
import { asElementId, surfacesAt, withUpgradePolicy, type BimElement } from "@permitzip/bim-kernel";
import { lintEdit } from "../src";
import { config, engineFor, FT, IN, Model, ROOF_ELEVATION, rulesFired } from "./fixtures";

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
