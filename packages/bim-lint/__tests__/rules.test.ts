/**
 * @jest-environment node
 *
 * Golden tests for every rule the data supports today: one fixture where it
 * fires and one near miss where it doesn't. Each fixture is the smallest
 * model that shows the case (LINT-CLASH-ENGINE.md § Proof).
 */
import { buildViewScene, executeCommand, withUpgradePolicy, type BimElement, type Command, type ModelState, type Sheet, type ViewElement, type Viewport } from "@permitzip/bim-kernel";
import { LintEngine, lintEdit, type Finding } from "../src";
import { DIFFUSER, FT, IN, linkedBuilding, Model, RETURN, ROOF_ELEVATION, rulesFired, SUPPLY, id, config, engineFor } from "./fixtures";
import { Building, referenceDistribution, TYPES } from "../../bim-kernel/__tests__/fixtures/electrical-building";

const meta = { version: 0, authoredRev: {} };
const docs = { partition: { level: "project", zone: "documents", discipline: "mechanical" as const } };

function view(viewId: string, over: Partial<ViewElement> = {}): ViewElement {
  return { ...meta, ...docs, id: id(viewId), kind: "view", name: viewId, viewType: "floor_plan", cropMin: { x: 0, y: 0 }, cropMax: { x: 60 * FT, y: 40 * FT }, props: { level: "Level 1" }, ...over } as ViewElement;
}

function sheet(sheetId: string, over: Partial<Sheet> = {}): Sheet {
  return { ...meta, ...docs, id: id(sheetId), kind: "sheet", number: "M-101", title: "Mechanical plan", viewIds: [], ...over } as Sheet;
}

function viewport(vpId: string, sheetId: string, viewId: string, center: { x: number; y: number }, size = { x: 300, y: 200 }): Viewport {
  return { ...meta, ...docs, id: id(vpId), kind: "viewport", sheetId: id(sheetId), viewId: id(viewId), center, size, scale: 48 } as Viewport;
}

const fired = (m: ModelState, rule: string, linked = [linkedBuilding()]) => rulesFired(m, linked).get(rule) ?? [];

describe("coordination", () => {
  it("clash-hard: a supply duct through the return at the same height", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[10, 10], [50, 10]], 9);
    m.duct("ra", RETURN, [[30, 0], [30, 30]], 9);
    const hits = fired(m.head, "clash-hard", []);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/(Supply|Return) Air 1 .* passes 1'-0" into (Supply|Return) Air 1/);
  });

  it("rechecks a warm model after both unit flips without changing findings or their fixes", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[10, 10], [50, 10]], 9);
    m.duct("ra", RETURN, [[30, 0], [30, 30]], 9);
    m.placeRtu("rtu-1", { x: 70 * FT, y: 20 * FT });
    const original = m.head;
    const engine = engineFor(original, [linkedBuilding()]);
    const options = { config: config({ ruleset: "issue" }) };
    const key = ({ message: _message, fix, ...data }: Finding) => ({ ...data, tool: fix?.tool });
    const flip = (expected: "imperial" | "metric", unitSystem: "imperial" | "metric") => {
      const before = m.head;
      const changedIds = m.ok({ type: "set_model_unit_system", expected, unitSystem });
      expect(changedIds).toEqual([]);
      expect(m.head.elements).toEqual(original.elements);
      expect(m.head.connections).toEqual(original.connections);
      const result = lintEdit(engine, { before, after: m.head, changedIds, options, budgetMs: Infinity });
      expect(result).toMatchObject({ status: "ok", new: [], resolved: [] });
      return engine.check(options);
    };

    const imperial = engine.check(options);
    expect(imperial.find((f) => f.rule === "clash-hard")).toMatchObject({
      message: expect.stringContaining(`passes 1'-0" into`),
      fix: { tool: "bim_offset_run", hint: expect.stringContaining(`at least 1'-0 1/2"`) },
    });
    const metric = flip("imperial", "metric");
    expect(metric.find((f) => f.rule === "clash-hard")).toMatchObject({
      message: expect.stringContaining("passes 305 mm into"),
      fix: { tool: "bim_offset_run", hint: expect.stringContaining("at least 318 mm") },
    });
    expect(metric.find((f) => f.rule === "outside-building")).toMatchObject({
      message: expect.stringContaining("3 048 mm past the edge"),
      linked: expect.arrayContaining([expect.objectContaining({ globalId: "2Fq-roof-slab" })]),
    });
    expect(metric.map(key)).toEqual(imperial.map(key));

    const move: Command = { type: "move_elements", ids: ["rtu-1"], delta: { x: -30 * FT, y: 0 } };
    const inImperial = executeCommand(original, move);
    const inMetric = executeCommand(m.head, move);
    if (!inImperial.ok || !inMetric.ok) throw new Error("both models should accept the same move");
    expect(inMetric.changedIds).toEqual(inImperial.changedIds);
    expect(inMetric.model.elements).toEqual(inImperial.model.elements);
    expect(inMetric.model.connections).toEqual(inImperial.model.connections);
    expect(flip("metric", "imperial")).toEqual(imperial);
  });

  it("clash-hard with the clearances set to 0: ducts that pass through each other are still a clash", () => {
    // The settings allow a clearance of 0. Boxes that overlap are 0 apart, which is not "further than the clearance".
    const m = new Model();
    m.duct("sa", SUPPLY, [[10, 10], [50, 10]], 9);
    m.duct("ra", RETURN, [[30, 0], [30, 30]], 9);
    const hits = rulesFired(m.head, [], { soft_clearance_in: 0, structure_clearance_in: 0 }).get("clash-hard") ?? [];
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/passes 1'-0" into/);
  });

  it("near miss: the return dropped 2 ft passes under with room to spare (no hard, no soft)", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[10, 10], [50, 10]], 9);
    m.duct("ra", RETURN, [[30, 0], [30, 30]], 7);
    expect(fired(m.head, "clash-hard", [])).toEqual([]);
    expect(fired(m.head, "clash-soft", [])).toEqual([]);
  });

  it("clash-soft: half an inch apart is inside the 1 in. clearance, not a hard clash", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[10, 10], [50, 10]], 9);
    // Supply bottom at 9 ft - 6 in.; return top half an inch below it.
    m.duct("ra", RETURN, [[30, 0], [30, 30]], 9 - (12 * IN + 0.5 * IN) / FT);
    expect(fired(m.head, "clash-hard", [])).toEqual([]);
    expect(fired(m.head, "clash-soft", [])[0]).toMatch(/is 0\.5" from (Supply|Return) Air 1 .*\(clearance 0'-1"\)/);
  });

  it("clash-self: a run that loops back across itself (bug log #21)", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[0, 0], [20, 0], [20, 10], [10, 10], [10, -10]], 9);
    const hits = fired(m.head, "clash-self", []);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/crosses its own system/);
  });

  it("near miss: an L and a U with elbows never clash with themselves", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[0, 0], [20, 0], [20, 10], [0, 10]], 9);
    const all = rulesFired(m.head, []);
    expect(all.get("clash-self") ?? []).toEqual([]);
    expect(all.get("clash-hard") ?? []).toEqual([]);
    expect(all.get("clash-soft") ?? []).toEqual([]);
  });

  it("clash-hard against the linked model: a duct through a linked beam names the beam", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[10, 20], [50, 20]], -1.5, { shape: "rect", width: 20 * IN, height: 12 * IN }, "lvl-roof");
    const e = engineFor(m.head, [linkedBuilding()]);
    const hits = e.check({ config: config() }).filter((f) => f.rule === "clash-hard");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.linked?.[0]).toMatchObject({ globalId: "2Fq-beam-w12", name: "BEAM W12x26" });
    expect(hits[0]?.message).toMatch(/BEAM W12x26 \(linked\)/);
  });

  it("near miss: the same duct with linked models switched off, and one below the beam", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[10, 20], [50, 20]], -1.5, undefined, "lvl-roof");
    expect(rulesFired(m.head, [linkedBuilding()], { include_linked: false }).get("clash-hard") ?? []).toEqual([]);
    const low = new Model();
    low.duct("sa", SUPPLY, [[10, 20], [50, 20]], -4, undefined, "lvl-roof");
    expect(fired(low.head, "clash-hard")).toEqual([]);
  });
});

describe("placement (bug log #27)", () => {
  it("outside-building and floating-equipment: an RTU off the roof edge", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 70 * FT, y: 20 * FT });
    expect(fired(m.head, "outside-building")[0]).toMatch(/RTU-1 is outside the modeled footprint, 10'-0" past the edge of ROOF \(linked\)/);
    expect(fired(m.head, "floating-equipment")[0]).toMatch(/no floor, roof or curb under it/);
  });

  it("reports the nearest linked slab edge without prescribing a move across a gap in coverage", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT }, 0, "lvl-1");
    const site = linkedBuilding();
    const patch = (name: string, x: number) => ({
      globalId: name, name, ifcClass: "IFCSLAB", kind: "slab" as const, storey: "LEVEL 01",
      box: [x * FT, 10 * FT, -FT, (x + 10) * FT, 30 * FT, 0] as const,
    });
    const partial = { ...site, elements: [patch("West", 0), patch("East", 60)] };
    const hits = engineFor(m.head, [partial]).check({ config: config({ ruleset: "issue" }) }).filter((f) => f.rule === "outside-building");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      elementIds: ["rtu-1"],
      severity: "error",
      linked: [{ globalId: "East" }],
      message: `RTU-1 is outside the modeled footprint, 20'-0" past the edge of East (linked)`,
      fix: { hint: expect.stringContaining("Verify model coverage") },
    });
    expect(hits[0]?.fix?.hint).not.toContain("21'-0");
    expect(fired(m.head, "outside-building", [site])).toEqual([]);
  });

  it("near miss: the same RTU on the roof", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT });
    expect(fired(m.head, "outside-building")).toEqual([]);
    expect(fired(m.head, "floating-equipment")).toEqual([]);
    expect(fired(m.head, "buried-equipment")).toEqual([]);
  });

  it("flags only the diffuser outside the linked ceiling", () => {
    const m = new Model();
    m.placeDiffuser("inside", { x: 5 * FT, y: 5 * FT });
    m.placeDiffuser("outside", { x: 20 * FT, y: 5 * FT });
    const link = linkedBuilding();
    const ceiling = { ...link.elements[0]!, kind: "covering" as const, ifcClass: "IFCCOVERING", box: [0, 0, 9 * FT, 10 * FT, 10 * FT, 10 * FT] as const };
    const hits = engineFor(m.head, [{ ...link, elements: [ceiling] }]).check({ config: config() });
    expect(hits.filter((f) => f.rule === "no-host").map((f) => f.elementIds)).toEqual([["outside"]]);
  });

  it("stays quiet with no building to compare with (no linked model, no slabs or rooms)", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 70 * FT, y: 20 * FT });
    expect(fired(m.head, "outside-building", [])).toEqual([]);
  });

  it("floating-equipment: 2 ft above the roof", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT }, 2 * FT);
    expect(fired(m.head, "floating-equipment")[0]).toMatch(/RTU-1 floats 2'-0" above ROOF \(linked\) \(top 24'-6"\)/);
  });

  it("buried-equipment: sunk 6 in. into the roof", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT }, -6 * IN);
    expect(fired(m.head, "buried-equipment")[0]).toMatch(/sunk 0'-6" into ROOF \(linked\)/);
  });

  // Site 7352 after bim_trace_rooms (Rev 149): three rough Level 1 rooms, no roof in our model,
  // RTUs on the Roof level. The lint said "RTU-1 floats 13'-7" above room 101 Dining / Bar".
  const room = (roomId: string, number: string, name: string, x0: number, y0: number, x1: number, y1: number) =>
    ({ ...meta, id: id(roomId), kind: "room", number, name, outline: [{ x: x0 * FT, y: y0 * FT }, { x: x1 * FT, y: y0 * FT }, { x: x1 * FT, y: y1 * FT }, { x: x0 * FT, y: y1 * FT }], areaSqM: 1, partition: { level: "Level 1", zone: "Z1", discipline: "architecture" } }) as BimElement;

  it("gives add-on rules the same linked scope for models, bodies, obstacles and surfaces", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT });
    const seen: boolean[][] = [];
    const e = new LintEngine([{
      id: "sample.linked", version: 1, pack: "sample", title: "Linked coverage", severity: "info",
      scope: "element", kinds: ["part"],
      run(ctx, el) {
        const box = ctx.body(el.id)!.box;
        seen.push([
          ctx.linked.length > 0,
          ctx.bodiesNear(box).some(b => b.linked !== null),
          ctx.obstaclesNear(box).some(b => b.linked !== null),
          ctx.surfacesNear(box).some(s => s.linked !== null),
          ctx.surfacesAt(40 * FT, 20 * FT).some(s => s.linked !== null),
        ]);
      },
    }]);
    e.build(m.head, [linkedBuilding()]);
    for (const include_linked of [true, false, true]) e.check({ config: config({ ruleset: "issue", include_linked }) });
    expect(seen).toEqual([Array(5).fill(true), Array(5).fill(false), Array(5).fill(true)]);
  });

  it("switches linked placement coverage on and off on a warm index without hiding native gaps", () => {
    const m = new Model();
    m.put(room("r-1", "1", "Office", 0, 0, 20, 40));
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT }, 0, "lvl-1");
    const e = engineFor(m.head, [linkedBuilding()]);
    const makeConfig = (include_linked: boolean) => config({ ruleset: "issue", include_linked });
    const gaps = (include: boolean) => e.check({ config: makeConfig(include), onlyRules: ["outside-building"] });
    expect(gaps(true)).toEqual([]);
    const native = gaps(false);
    expect(native).toHaveLength(1);
    expect(native[0]).toMatchObject({
      id: "outside-building:rtu-1", severity: "error",
      message: `RTU-1 is outside every room on its level: 20'-0" past room 1 Office`,
    });
    expect(native[0]?.linked).toBeUndefined();
    expect(gaps(true)).toEqual([]);
    expect(e.availability(makeConfig(false))).toEqual(engineFor(m.head, []).availability(makeConfig(false)));
  });

  it("measures a linked corner from the equipment center in model units and respects link exclusion", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT }, 0, "lvl-1");
    m.ok({ type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" });
    const site = { ...linkedBuilding(), elements: [{
      globalId: "corner", name: "East", kind: "slab" as const, ifcClass: "IFCSLAB", storey: "LEVEL 01",
      box: [43 * FT, 24 * FT, -FT, 53 * FT, 34 * FT, 0] as const,
    }] };
    const e = engineFor(m.head, [site]);
    const gaps = (include_linked: boolean) => e.check({ config: config({ ruleset: "issue", include_linked }), onlyRules: ["outside-building"] });
    expect(gaps(false)).toEqual([]);
    expect(gaps(true)).toMatchObject([{
      id: "outside-building:rtu-1|linked:corner", severity: "error",
      message: "RTU-1 is outside the modeled footprint, 1 524 mm past the edge of East (linked)",
      fix: { hint: "Verify model coverage and alignment on this level before moving the equipment." },
    }]);
    expect(gaps(false)).toEqual([]);
  });

  it("a Level 1 room is not what a roof-top unit stands on (7352: RTU-1 'floats 13 ft above room 101')", () => {
    const m = new Model(false);
    m.ok({ type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
    m.ok({ type: "create_level", levelId: "lvl-roof", name: "Roof", elevationMm: 4140.2 });
    m.put(room("r-101", "101", "Dining / Bar", 0, 0, 60, 40));
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT });
    expect(fired(m.head, "floating-equipment", [])).toEqual([]);
    expect(fired(m.head, "outside-building", [])).toEqual([]);
  });

  it("near miss: a unit standing in the room's own level still floats when lifted off its floor", () => {
    const m = new Model();
    m.put(room("r-101", "101", "Dining / Bar", 0, 0, 60, 40));
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT }, 3 * FT, "lvl-1");
    expect(fired(m.head, "floating-equipment", [])[0]).toMatch(/RTU-1 floats 3'-0" above room 101 Dining \/ Bar/);
  });

  it("outside traced rooms only says so: it isn't 'outside the building' (7352: Panel D past room 101)", () => {
    const m = new Model();
    m.put(room("r-101", "101", "Dining / Bar", 0, 0, 60, 40));
    m.placeRtu("rtu-4", { x: -25 * FT, y: 20 * FT }, 0, "lvl-1");
    expect(fired(m.head, "outside-building", [])[0]).toBe(`RTU-4 is outside every room on its level: 25'-0" past room 101 Dining / Bar`);
  });

  it("the architect's grass, parking and sidewalk slabs are the site, not the building", () => {
    const site = linkedBuilding();
    const grass = { globalId: "2Fq-grass", name: 'Floor:Generic - 12" grass:1111500', ifcClass: "IFCSLAB", kind: "slab" as const, storey: "Grade", box: [-200 * FT, -200 * FT, -1 * FT, 300 * FT, 300 * FT, -0.17 * FT] as const, hull: [-200 * FT, -200 * FT, 300 * FT, -200 * FT, 300 * FT, 300 * FT, -200 * FT, 300 * FT] };
    const linked = { ...site, elements: [...site.elements, grass] };
    const m = new Model();
    m.placeRtu("rtu-4", { x: 90 * FT, y: 20 * FT });
    const all = rulesFired(m.head, [linked]);
    expect(all.get("outside-building")?.[0]).toMatch(/RTU-4 is outside the modeled footprint, 30'-0" past the edge of ROOF \(linked\)/);
    expect(all.get("floating-equipment") ?? []).toEqual([]);
  });

  it("our own slabs count as the building too", () => {
    const m = new Model();
    m.put({ ...meta, id: id("slab-roof"), kind: "slab", outline: [{ x: 0, y: 0 }, { x: 60 * FT, y: 0 }, { x: 60 * FT, y: 40 * FT }, { x: 0, y: 40 * FT }], thickness: 300, partition: { level: "ROOF", zone: "Z1", discipline: "architecture" } } as BimElement);
    m.placeRtu("rtu-1", { x: 70 * FT, y: 20 * FT });
    expect(fired(m.head, "outside-building", [])[0]).toMatch(/past the edge of slab/);
  });
});

describe("systems", () => {
  it("system-without-terminals: an RTU's supply that reaches no diffuser (#13); a diffuser on it clears it", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 0, y: 0 }, 12 * FT, "lvl-1");
    m.ok({ type: "route_run", idPrefix: "sa", levelId: "lvl-1", domain: "duct", size: { shape: "rect", width: 14 * IN, height: 10 * IN }, elevationMm: 10 * FT, system: SUPPLY, points: [{ x: 20 * FT, y: 0 }], from: { kind: "part", partId: "rtu-1", connectorId: "supply" } });
    expect(fired(m.head, "system-without-terminals", [])[0]).toMatch(/Supply Air 1 serves RTU-1 but reaches no air terminals/);

    const ok = new Model();
    ok.placeRtu("rtu-1", { x: 0, y: 0 }, 12 * FT, "lvl-1");
    ok.placeDiffuser("sd-1", { x: 20 * FT, y: 0 }, 8 * FT);
    ok.ok({ type: "route_run", idPrefix: "sa", levelId: "lvl-1", domain: "duct", size: { shape: "rect", width: 14 * IN, height: 10 * IN }, elevationMm: 10 * FT, system: SUPPLY, points: [], from: { kind: "part", partId: "rtu-1", connectorId: "supply" }, to: { kind: "part", partId: "sd-1", connectorId: "neck" } });
    expect(fired(ok.head, "system-without-terminals", [])).toEqual([]);
  });

  it("zero-flow-terminal: a diffuser at 0 CFM; near miss at 150 CFM", () => {
    const m = new Model();
    m.placeDiffuser("sd-0", { x: 10 * FT, y: 10 * FT }, 9 * FT, 0);
    m.placeDiffuser("sd-1", { x: 20 * FT, y: 10 * FT }, 9 * FT, 150);
    const hits = fired(m.head, "zero-flow-terminal", []);
    expect(hits).toEqual(["SD-0 has 0 CFM"]);
  });

  it("zero-flow-terminal uses the routing demand for a custom terminal and respects an explicit zero", () => {
    const m = new Model();
    if (!DIFFUSER) throw new Error("Missing diffuser");
    for (const [i, airflow] of [190, 0, 190].entries()) {
      const base = DIFFUSER.definition;
      const partType = {
        ...base,
        instanceParams: base.instanceParams.filter((p) => p.name !== "airflow"),
        tagFields: ["mark"],
        connectors: base.connectors.map((c) => ({ ...c, flow: i === 2 ? 0 : undefined })),
      };
      const partId = "custom-" + i;
      m.ok({ type: "place_part", partId, typeId: "test-" + i, partType, mark: "T-" + i, levelId: "lvl-1", position: { x: i * 10 * FT, y: 0 } });
      withUpgradePolicy(() => true, () => m.ok({ type: "set_element_values", elementIds: [partId], values: { "mechanical.airflow": airflow } }));
    }
    expect(fired(m.head, "zero-flow-terminal", []).sort()).toEqual(["T-1 has 0 CFM", "T-2 has 0 CFM"]);
    m.ok({ type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" });
    expect(fired(m.head, "zero-flow-terminal", []).sort()).toEqual(["T-1 has 0 L/s", "T-2 has 0 L/s"]);
  });

  it("part-draws-nothing: a part type whose only feature has no size draws nothing in 3D (#20); the built-in RTU draws", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT });
    // The kernel refuses a type with no shape or no symbol; one whose only feature has no size gets past it and draws nothing in 3D.
    const def = { ...TYPES.receptacle, familyName: "Empty part", geometry: [{ kind: "box" as const, center: [0, 0, 0] as [number, number, number], size: [0, 0, 0] as [number, number, number] }] };
    m.ok({ type: "place_part", partId: "ghost", typeId: "type-ghost", partType: def, levelId: "lvl-1", position: { x: 10 * FT, y: 10 * FT }, mark: "GHOST-1" });
    const hits = fired(m.head, "part-draws-nothing", []);
    expect(hits).toEqual(["GHOST-1 has a plan symbol but no solid: it draws nothing in 3D, sections or clash checks"]);
  });

  it("unit-sanity: a 150 in. duct (mm read as inches) and a 1 ft crop; near miss: a 24 in. duct", () => {
    const m = new Model();
    m.duct("big", SUPPLY, [[0, 0], [40, 0]], 9, { shape: "rect", width: 150 * IN, height: 12 * IN });
    m.duct("ok", RETURN, [[0, 30], [40, 30]], 9, { shape: "rect", width: 24 * IN, height: 12 * IN });
    m.put(view("v-tiny", { cropMin: { x: 0, y: 0 }, cropMax: { x: 175, y: 175 } }));
    const hits = fired(m.head, "unit-sanity", []);
    expect(hits).toHaveLength(2);
    expect(hits.join("\n")).toMatch(/150 in\. across/);
    expect(hits.join("\n")).toMatch(/v-tiny's crop is 0'-6 7\/8" x 0'-6 7\/8"/);
  });

  it("open-validation-issue: a run on a level that no longer exists names the issue", () => {
    const m = new Model();
    const ids = m.duct("sa", SUPPLY, [[0, 0], [20, 0]], 9);
    const seg = m.head.elements[ids.find((x) => x.startsWith("sa-s")) as string];
    if (seg?.kind !== "run_segment") throw new Error("no segment");
    m.put({ ...seg, levelId: id("lvl-gone") });
    expect(fired(m.head, "open-validation-issue", [])[0]).toMatch(/Open issue: .*which does not exist/);
  });
});

describe("documents", () => {
  it("level-name-mismatch: Level 1 against a linked model with only '01 - Ground' (#7); 'LEVEL 01' matches", () => {
    const m = new Model();
    m.put(view("v-l1"));
    const odd = linkedBuilding({ storeys: [{ name: "01 - Ground", elevationMm: 100 }, { name: "ROOF", elevationMm: ROOF_ELEVATION }] });
    expect(fired(m.head, "level-name-mismatch", [odd])[0]).toMatch(/level Level 1 matches no level in Architecture \(it has 01 - Ground, ROOF\)/);
    expect(fired(m.head, "level-name-mismatch", [linkedBuilding()])).toEqual([]);
  });

  it("view-shows-nothing: a crop 1,000 ft away from everything; near miss over the building", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[10, 10], [50, 10]], 9);
    m.put(view("v-far", { cropMin: { x: 1000 * FT, y: 1000 * FT }, cropMax: { x: 1060 * FT, y: 1040 * FT } }), view("v-near"));
    const hits = fired(m.head, "view-shows-nothing", []);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/View v-far shows nothing/);
  });

  it("view-shows-nothing: the unresolved member still draws its stick, but only inside a visible crop", () => {
    const m = new Model();
    const crop = { cropMin: { x: 2000, y: -500 }, cropMax: { x: 4000, y: 500 } };
    m.put(
      {
        ...meta, id: id("B1"), kind: "beam", classId: "struct.beam_steel", sectionName: "W16X26", values: { "struct.section": 42 },
        start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, partition: { level: "Level 1", zone: "A", discipline: "structure" },
      },
      view("visible", crop),
      view("hidden", { ...crop, props: { level: "Level 1", hiddenElementIds: ["B1"] } }),
      view("setback", { cropMin: { x: 0, y: -500 }, cropMax: { x: 100, y: 500 } }),
      view("other", { ...crop, props: { level: "ROOF" } }),
    );
    const lines = (key: string) => buildViewScene(m.head, key).scene.primitives.filter((p) => p.kind === "line");
    expect(lines("visible")).toHaveLength(1);
    for (const key of ["hidden", "setback", "other"]) expect(lines(key)).toEqual([]);
    const findings = engineFor(m.head).check({ config: config({ ruleset: "issue" }) });
    const ids = (rule: string) => findings.filter((f) => f.rule === rule).flatMap((f) => f.elementIds).sort();
    expect(ids("struct.beam_section_unresolved")).toEqual(["B1"]);
    expect(ids("view-shows-nothing")).toEqual(["hidden", "other", "setback"]);
  });

  it("empty-schedule-on-sheet: plumbing fixtures schedule on a sheet with none in the model (#10)", () => {
    const m = new Model();
    m.placeRtu("rtu-1", { x: 40 * FT, y: 20 * FT });
    const schedule = (viewId: string, category: "plumbing_fixture" | "mechanical_equipment") => view(viewId, { viewType: "schedule", props: { schedule: { category, columns: [{ field: "mark" }] } } });
    m.put(schedule("v-pf", "plumbing_fixture"), schedule("v-me", "mechanical_equipment"), sheet("s-1"), viewport("vp-pf", "s-1", "v-pf", { x: 200, y: 150 }), viewport("vp-me", "s-1", "v-me", { x: 600, y: 150 }));
    expect(fired(m.head, "empty-schedule-on-sheet", [])).toEqual(["Schedule v-pf is on a sheet with no rows (it prints NONE)"]);
  });

  it("empty-schedule-on-sheet: a v2 list schedule that prints its emptyText (#1292); one with rows and one off the sheet stay quiet", () => {
    const m = new Model();
    m.duct("sa", SUPPLY, [[0, 0], [20, 0]], 9);
    const v2 = (viewId: string, cls: string) =>
      view(viewId, {
        viewType: "schedule",
        props: {
          scheduleV2: {
            name: viewId,
            source: { kind: "classes", classes: [cls], includeSubclasses: true },
            columns: [{ id: "mark", kind: "field", path: "mark", heading: "MARK" }],
            filters: [],
            sort: [],
            groups: [],
            grandTotals: false,
            itemize: true,
            presentation: { kind: "list" },
            display: { textSizeMm: 2.38, emptyText: "NONE" },
          },
        },
      });
    m.put(v2("v-pipes", "mep.pipe"), v2("v-ducts", "mep.duct"), v2("v-loose", "mep.pipe"), sheet("s-1"), viewport("vp-pipes", "s-1", "v-pipes", { x: 200, y: 150 }), viewport("vp-ducts", "s-1", "v-ducts", { x: 600, y: 150 }));
    expect(fired(m.head, "empty-schedule-on-sheet", [])).toEqual(["Schedule v-pipes is on a sheet with no rows (it prints NONE)"]);
  });

  it("title-field-not-printing: the title block prints the model id as the project (#1); a project name clears it", () => {
    const m = new Model();
    m.put(sheet("s-1", { props: { fields: { project_number: "7334" } } }));
    expect(fired(m.head, "title-field-not-printing", [])[0]).toMatch(/prints the model id site-7334/);
    const e = engineFor(m.head);
    expect(e.check({ config: config({ ruleset: "documents" }), projectName: "Hilltop Bistro" }).filter((f) => f.rule === "title-field-not-printing")).toEqual([]);
  });

  it("title-field-not-printing: fields an A4 title block has no room for are named, with a room hint (#716)", () => {
    const m = new Model();
    const fields = { client: "Northgate", address: "12 Example Way", drawn_by: "AB", checked_by: "CD", date: "2026-12-09", status: "FOR REVIEW" };
    m.put(sheet("s-1", { props: { titleBlock: "iso_a4_mutinybim", fields, revisions: [{ number: "1", date: "2026-12-01", description: "Issue" }] } }));
    const e = engineFor(m.head);
    const found = e.check({ config: config({ ruleset: "documents" }), projectName: "Hilltop Bistro" }).filter((f) => f.rule === "title-field-not-printing");
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toMatch(/set but no room to print above the revision table/);
    expect(found[0]?.fix?.hint).toMatch(/larger paper/);
  });

  it("labels-collide-on-sheet: two spaces whose labels print on the same spot; near miss: the same spaces apart", () => {
    const square = (x: number, y: number, w: number) => [{ x: x * FT, y: y * FT }, { x: (x + w) * FT, y: y * FT }, { x: (x + w) * FT, y: (y + w) * FT }, { x: x * FT, y: (y + w) * FT }];
    const placed = (closetAt: number) => {
      const m = new Model();
      m.put(view("v-a"), sheet("s-1"), viewport("vp-a", "s-1", "v-a", { x: 300, y: 250 }));
      m.ok({ type: "create_space", spaces: [{ spaceId: "sp-a", levelId: "lvl-1", number: "101", name: "Office", outline: square(2, 2, 12) }, { spaceId: "sp-b", levelId: "lvl-1", number: "102", name: "Storage", outline: square(closetAt, closetAt, 4) }] } as Command);
      return m;
    };
    // The storage room sits in the office's middle: both names print at (8 ft, 8 ft).
    const hits = fired(placed(6).head, "labels-collide-on-sheet", []);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/^Sheet M-101: \d+ labels in \d+ collisions \(estimated text boxes\); "/);
    expect(hits[0]).toMatch(/space label sp-a/);
    expect(fired(placed(24).head, "labels-collide-on-sheet", [])).toEqual([]);
  });

  it("labels-collide-on-sheet: two notes on top of each other on the sheet itself; near miss: the same notes apart", () => {
    const placed = (y: number) => {
      const m = new Model();
      m.put(sheet("s-1"));
      m.ok({ type: "add_drawing_item", itemId: "note-a", ownerId: "s-1", shape: "text", points: [{ x: 60, y: 60 }], text: "VERIFY IN FIELD" } as Command);
      m.ok({ type: "add_drawing_item", itemId: "note-b", ownerId: "s-1", shape: "text", points: [{ x: 64, y }], text: "SEE STRUCTURAL" } as Command);
      return m;
    };
    const hits = fired(placed(61).head, "labels-collide-on-sheet", []);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/^Sheet M-101: 2 labels in 1 collisions \(estimated text boxes\); "note" \(note note-[ab]\) and "note" \(note note-[ab]\) at /);
    expect(fired(placed(80).head, "labels-collide-on-sheet", [])).toEqual([]);
  });

  it("viewport-off-sheet: a viewport hanging off the paper, and two overlapping; near miss: two side by side", () => {
    const m = new Model();
    m.put(view("v-a"), view("v-b"), view("v-c"), sheet("s-1"), viewport("vp-a", "s-1", "v-a", { x: 900, y: 300 }), viewport("vp-b", "s-1", "v-b", { x: 200, y: 200 }), viewport("vp-c", "s-1", "v-c", { x: 300, y: 250 }));
    const hits = fired(m.head, "viewport-off-sheet", []);
    expect(hits).toEqual(expect.arrayContaining([expect.stringMatching(/v-a hangs off sheet M-101/), expect.stringMatching(/v-b and v-c overlap/)]));
    const ok = new Model();
    ok.put(view("v-a"), view("v-b"), sheet("s-1"), viewport("vp-a", "s-1", "v-a", { x: 200, y: 200 }), viewport("vp-b", "s-1", "v-b", { x: 550, y: 200 }));
    expect(fired(ok.head, "viewport-off-sheet", [])).toEqual([]);
  });

  it("edited-operator-view: the agent changing a person's {3D - name} view; an ordinary view is fine", () => {
    const m = new Model();
    m.put(view("v-3d", { name: "{3D - avery}", viewType: "three_d", props: {} }), view("v-plan"));
    const e = engineFor(m.head);
    const run = (ids: string[]) => e.run({ box: null, documents: ids, changed: ids }, { config: config(), editedByAgent: true }).filter((f) => f.rule === "edited-operator-view");
    expect(run(["v-3d"]).map((f) => f.message)).toEqual(["The agent changed {3D - avery}, a person's own working view; make a new view instead"]);
    expect(run(["v-plan"])).toEqual([]);
  });
});

describe("electrical", () => {
  function withOneLine(b: Building, hints: Record<string, unknown> = {}): Building {
    b.ok({ type: "create_view", viewId: "v-one-line", name: "Power", viewType: "detail", props: { diagram: { kind: "one_line", hints } } });
    return b;
  }

  it("not-fed and phantom-utility: an unfed panel; the one-line no longer draws a utility above it (#28)", () => {
    const b = withOneLine(new Building());
    b.place("p1", "panel208", { panel_name: "P1" }, "P1");
    const all = rulesFired(b.head, []);
    expect(all.get("not-fed")).toEqual(["P1 is not fed from anything"]);
    // The one-line stopped drawing the phantom utility; the rule stays as the guard should it come back.
    expect(all.get("phantom-utility") ?? []).toEqual([]);
  });

  it("near miss: the fed reference distribution has neither", () => {
    const b = withOneLine(referenceDistribution());
    const all = rulesFired(b.head, []);
    expect(all.get("not-fed") ?? []).toEqual([]);
    expect(all.get("phantom-utility") ?? []).toEqual([]);
  });

  it("fed-from-text-mismatch: H1 typed as fed from LP-2 while the feeder says MDP (#29); MDP, mdp and MDP-1 name the feeder", () => {
    const b = referenceDistribution();
    b.ok({ type: "set_parameters", id: "h1", scope: "instance", values: { fed_from: "LP-2" } });
    expect(rulesFired(b.head, []).get("fed-from-text-mismatch")?.[0]).toMatch(/typed Fed from says LP-2 but it is fed from MDP/);
    for (const typed of ["mdp", "MDP-1"]) {
      const same = referenceDistribution();
      same.ok({ type: "set_parameters", id: "h1", scope: "instance", values: { fed_from: typed } });
      expect(rulesFired(same.head, []).get("fed-from-text-mismatch") ?? []).toEqual([]);
    }
  });

  it("fed-from-text-mismatch: P1 typed as fed from MDP with no feeder link says nothing feeds it (#29); no typed text stays quiet", () => {
    const b = new Building();
    b.place("p1", "panel208", { panel_name: "P1", fed_from: "MDP" }, "P1");
    const all = rulesFired(b.head, []);
    expect(all.get("fed-from-text-mismatch")).toEqual(["P1's typed Fed from says MDP but nothing feeds it"]);
    expect(all.get("not-fed")).toEqual(["P1 is not fed from anything"]);
    const blank = new Building();
    blank.place("p1", "panel208", { panel_name: "P1" }, "P1");
    expect(rulesFired(blank.head, []).get("fed-from-text-mismatch") ?? []).toEqual([]);
  });
});

describe("availability", () => {
  it("names the rules that can't run on this model yet, and why", () => {
    const e = engineFor(new Model().head);
    const off = e.availability(config({ ruleset: "issue" })).filter((r) => !r.available);
    expect(off.map((r) => r.rule).sort()).toEqual([
      "clearance-intrusion",
      "envelope-missing-thermal-data",
      "envelope-missing-thermal-zone",
      "level-name-mismatch",
      "no-host",
      "off-linked-drawing",
      "stack-base-branch-too-close",
      "stale-print-before-issue",
    ]);
    for (const r of off) expect(r.reason).toBeTruthy();
  });
});
