/**
 * @jest-environment node
 *
 * Idea #254 from Mike's idea bank: a later step can change an element an
 * add-on made. `set_element_placement` on a stair was refused ("types,
 * placements and locks are for walls, …"), so the only fix for a stair drawn
 * with the wrong run was delete and create under the same id. It now moves
 * the saved record on its own level through the kind's `create.relocate`, so
 * the add-on's rules check the move against what the record keeps (an
 * imported riser count), and the id, zone, group, phases and source stay.
 */
import { asRailing, asRoof, asStair, railingPath, stairGeometry } from "@permitzip/bim-pack-architecture";
import { ELEMENT_KIND_POINT, measuredPlanRings, readSetStillValid, type BimElement } from "../src";
import { contribute, definePack, PackSet, withPackSet } from "../src/packs";
import { kindRowFaceProblems } from "../src/registry/kind-row-faces";
import { element, Log, twoLevels } from "./a13a-fixtures";

const line = (start: { x: number; y: number }, end: { x: number; y: number }) => ({ kind: "line" as const, levelId: "L1", start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center" as const, vertical: "bottom" as const });

function withStair() {
  const m = twoLevels();
  m.ok({ type: "create_element", elementId: "repro-stair", kind: "architecture.stair", levelId: "L1", size: { widthMm: 1200 }, values: { "architecture.risers": 24 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6160, y: 0 } } });
  return m;
}

describe("set_element_placement on an add-on kind", () => {
  it.each(["explicit", "inferred"])("tracks the %s upper level when checking a stair run", (top) => {
    const m = twoLevels();
    m.ok({ type: "create_level", levelId: "L3", name: "Level 3", elevationMm: 8000 });
    const made = m.ok({
      type: "create_element", elementId: "rise", kind: "architecture.stair", levelId: "L1",
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } },
      ...(top === "explicit" ? { values: { "architecture.top_level": "L2" } } : {}),
    });
    const base = m.head;
    const move = { type: "set_element_placement", elementId: "rise", placement: line({ x: 0, y: 0 }, { x: 5400, y: 0 }) };
    const moved = m.ok(move);
    expect(asStair(element(m.head, "rise"))?.end.x).toBe(5400);
    const concurrent = new Log(base);
    concurrent.ok({ type: "create_level", levelId: "mid", name: "Mezzanine", elevationMm: 1500 });
    for (const change of [moved, made]) {
      expect(readSetStillValid(concurrent.head, change.readSet)).toBe(top === "explicit");
    }
    const upper = element(base, "L2");
    if (upper.kind !== "level") throw new Error("Expected a level");
    const raised = { ...base, elements: { ...base.elements, L2: { ...upper, version: upper.version + 1, elevationMm: 4400 } } };
    const again = new Log(raised);
    again.ok(move);
    expect(asStair(element(again.head, "rise"))?.end.x).toBe(6720);
    for (const change of [moved, made]) {
      expect(change.readSet.L2).toBe(upper.version);
      expect(readSetStillValid(raised, change.readSet)).toBe(false);
      if (top === "explicit") expect(change.readSet.L3).toBeUndefined();
    }
  });

  it("validates an inferred storey created by the batch against its original input", () => {
    const m = twoLevels();
    const before = m.head;
    const made = m.ok({ type: "batch_edits", commands: [
      { type: "create_level", levelId: "mid", name: "Mezzanine", elevationMm: 1500 },
      { type: "create_element", elementId: "flight", kind: "architecture.stair", levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } },
    ] });
    expect(readSetStillValid(before, made.readSet)).toBe(true);
    const concurrent = new Log(before);
    concurrent.ok({ type: "create_level", levelId: "nearer", name: "Intermediate", elevationMm: 1000 });
    expect(readSetStillValid(concurrent.head, made.readSet)).toBe(false);
  });

  it("tracks a storey inserted below a top raised earlier in the same batch", () => {
    const m = twoLevels();
    const before = m.head;
    const command = { type: "batch_edits", commands: [
      { type: "update_level", levelId: "L2", elevationMm: 6000 },
      { type: "create_element", elementId: "flight", kind: "architecture.stair", levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } },
    ] };
    const made = m.ok(command);
    expect(asStair(element(m.head, "flight"))?.end.x).toBe(9240);
    expect(readSetStillValid(before, made.readSet)).toBe(true);

    const concurrent = new Log(before);
    concurrent.ok({ type: "create_level", levelId: "high", name: "Level 3", elevationMm: 7000 });
    concurrent.ok({ type: "create_level", levelId: "datum", name: "Ceiling", elevationMm: 4500 });
    expect(readSetStillValid(concurrent.head, made.readSet)).toBe(true);

    // L2 is still the next storey before the batch, but no longer after its first step.
    concurrent.ok({ type: "create_level", levelId: "mid", name: "Mezzanine", elevationMm: 5000 });
    const changed = concurrent.head;
    concurrent.ok(command);
    expect(asStair(element(concurrent.head, "flight"))?.end.x).toBe(7840);
    expect(readSetStillValid(changed, made.readSet)).toBe(false);
  });

  it("moves a stair through the add-on's own rules, keeping its id, width and values", () => {
    const m = withStair();
    const before = element(m.head, "repro-stair");
    m.ok({ type: "set_element_placement", elementId: "repro-stair", placement: line({ x: 1000, y: 2000 }, { x: 1000, y: 8440 }) });
    const after = element(m.head, "repro-stair");
    const stair = asStair(after);
    expect(stair).toMatchObject({ id: "repro-stair", start: { x: 1000, y: 2000 }, end: { x: 1000, y: 8440 }, widthMm: 1200, risers: 24 });
    expect(after.version).toBeGreaterThan(before.version);
    expect(stair && stairGeometry(stair, m.head.elements)?.risers).toBe(24);
  });

  it("runs the add-on's checks: a run too short for its treads is stretched as on create", () => {
    const m = withStair();
    m.ok({ type: "set_element_placement", elementId: "repro-stair", placement: line({ x: 0, y: 0 }, { x: 2000, y: 0 }) });
    const stair = asStair(element(m.head, "repro-stair"));
    const g = stair && stairGeometry(stair, m.head.elements);
    expect(g?.treadMm).toBeGreaterThanOrEqual(240);
    expect(stair?.end.x).toBeGreaterThan(2000);
  });

  it.each([{ rollDeg: 10 }, { topOffsetMm: 25 }])("refuses an unsupported line setting %j without moving the stair", (setting) => {
    const m = withStair();
    const before = m.head;
    const placement = { ...line({ x: 100, y: 0 }, { x: 6540, y: 0 }), ...setting };
    expect(m.refused({ type: "set_element_placement", elementId: "repro-stair", placement })).toMatch(/give only its level and plan points/);
    expect(m.head).toBe(before);
  });

  it.each([{ lateral: "left" }, { lateral: "right" }, { vertical: "center" }, { vertical: "top" }])("refuses unsupported line alignment %j without moving the stair", (setting) => {
    const m = withStair();
    const before = m.head;
    const placement = line({ x: 100, y: 0 }, { x: 6540, y: 0 });
    expect(m.refused({ type: "set_element_placement", elementId: "repro-stair", placement: { ...placement, ...setting } })).toContain('use lateral "center" and vertical "bottom"');
    expect(m.head).toBe(before);
    m.ok({ type: "set_element_placement", elementId: "repro-stair", placement });
    expect(asStair(element(m.head, "repro-stair"))?.start).toEqual(placement.start);
  });

  it.each([{ vertical: "center" }, { vertical: "top" }, { spanDirectionDeg: 0 }, { spanDirectionDeg: 90 }])("refuses unsupported area settings %j without moving the roof", (setting) => {
    const m = twoLevels();
    const outline = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 0, y: 1000 }];
    m.ok({ type: "create_element", elementId: "roof-1", kind: "architecture.roof", levelId: "L2", placement: { kind: "area", outline } });
    const before = m.head;
    const placement = { kind: "area", levelId: "L2", outline: outline.map(({ x, y }) => ({ x: x + 100, y })), offsetMm: 0, vertical: "bottom" };
    expect(m.refused({ type: "set_element_placement", elementId: "roof-1", placement: { ...placement, ...setting } })).toContain('use vertical "bottom" and omit the span direction');
    expect(m.head).toBe(before);
    m.ok({ type: "set_element_placement", elementId: "roof-1", placement });
    expect(asRoof(element(m.head, "roof-1"))?.outline).toEqual(placement.outline);
  });

  it("rejects a collapsed stair before creation or relocation, including after rounding", () => {
    const m = withStair();
    const before = m.head;
    const start = { x: 200, y: 100 };
    for (const dx of [0, 0.0004]) {
      const end = { x: start.x + dx, y: start.y };
      expect(m.refused({ type: "create_element", elementId: "bad-stair", kind: "architecture.stair", levelId: "L1", placement: { kind: "line", start, end } })).toMatch(/same point/);
      expect(m.refused({ type: "set_element_placement", elementId: "repro-stair", placement: line(start, end) })).toMatch(/same point/);
      expect(m.head).toBe(before);
    }
    // A short but directional run still uses the original 24 risers and stretches to 23 treads.
    m.ok({ type: "set_element_placement", elementId: "repro-stair", placement: line(start, { x: 201, y: 100 }) });
    expect(element(m.head, "repro-stair")).toMatchObject({ start, end: { x: 6640, y: 100 }, risers: 24 });
  });

  it("refuses what the add-on does not take, in words", () => {
    const m = withStair();
    expect(m.refused({ type: "set_element_placement", elementId: "repro-stair", placement: { kind: "area", levelId: "L1", outline: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], offsetMm: 0, vertical: "bottom" } })).toBe("A stair is placed as a line, not an area");
    expect(m.refused({ type: "set_element_placement", elementId: "repro-stair", placement: line({ x: 0, y: 0 }, { x: 6160, y: 0 }), heightMm: 3000 })).toBe(
      "A stair's height, offsets and slope are set by the add-on that defines it; give only its level and plan points here",
    );
    expect(m.refused({ type: "set_element_placement", elementId: "repro-stair", placement: { ...line({ x: 0, y: 0 }, { x: 6160, y: 0 }), levelId: "L2" } })).toBe("A stair moves on its own level (L1); to put it on L2, delete it and draw it again there");
    expect(asStair(element(m.head, "repro-stair"))?.end).toEqual({ x: 6160, y: 0 });
  });

  it("keeps the stair's group and phases: a move is not a new element", () => {
    const m = withStair();
    m.ok({ type: "create_group", groupId: "g-core", name: "Core" });
    m.ok({ type: "assign_elements_to_group", ids: ["repro-stair"], groupId: "g-core" });
    m.ok({ type: "create_phase", phaseId: "ph-new", name: "New" });
    m.ok({ type: "create_phase", phaseId: "ph-later", name: "Later" });
    m.ok({ type: "set_element_phases", ids: ["repro-stair"], phaseCreated: "ph-new", phaseDemolished: "ph-later" });
    m.ok({ type: "set_element_placement", elementId: "repro-stair", placement: line({ x: 1000, y: 2000 }, { x: 1000, y: 8440 }) });
    expect(element(m.head, "repro-stair")).toMatchObject({ start: { x: 1000, y: 2000 }, groupId: "g-core", phaseCreated: "ph-new", phaseDemolished: "ph-later" });
  });

  it("keeps settings an IFC import stored on the record itself, not in its values", () => {
    // As ROOF_IMPORT_RULE and STAIR_IMPORT_RULE write them: flat fields, no creation values.
    const stamp = { version: 0, authoredRev: {}, provenance: { ifcGlobalId: "0Imported00000000000001", source: "ifc" } };
    const stair = { ...stamp, id: "ifc-stair", kind: "architecture.stair", levelId: "L1", partition: { level: "Level 1", zone: "*", discipline: "architecture" }, start: { x: 0, y: 0 }, end: { x: 6440, y: 0 }, widthMm: 1100, risers: 24 };
    const roof = { ...stamp, id: "ifc-roof", kind: "architecture.roof", levelId: "L2", partition: { level: "Level 2", zone: "*", discipline: "architecture" }, outline: [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 4000 }, { x: 0, y: 4000 }], thicknessMm: 300, baseOffsetMm: 1500 };
    const start = twoLevels().head;
    const m = new Log({ ...start, elements: { ...start.elements, "ifc-stair": stair as unknown as BimElement, "ifc-roof": roof as unknown as BimElement } });

    m.ok({ type: "set_element_placement", elementId: "ifc-stair", placement: line({ x: 0, y: 3000 }, { x: 6440, y: 3000 }) });
    const moved = asStair(element(m.head, "ifc-stair"));
    expect(moved).toMatchObject({ start: { x: 0, y: 3000 }, widthMm: 1100, risers: 24 });
    expect(moved && stairGeometry(moved, m.head.elements)?.risers).toBe(24);

    const outline = [{ x: 1000, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 1000, y: 4000 }];
    m.ok({ type: "set_element_placement", elementId: "ifc-roof", placement: { kind: "area", levelId: "L2", outline, offsetMm: 0, vertical: "bottom" } });
    expect(asRoof(element(m.head, "ifc-roof"))).toMatchObject({ outline, thicknessMm: 300, baseOffsetMm: 1500 });
    for (const id of ["ifc-stair", "ifc-roof"]) expect(element(m.head, id)).toMatchObject({ provenance: stamp.provenance });
  });
  it("checks an imported stair's own riser count, not the count a new stair would get", () => {
    // Levels 4000 mm apart: a new stair gets 23 risers (22 treads). This one was imported with 24 (23 treads).
    // A 5400 mm run gives 22 treads of 245 mm but 23 of 235 mm, under the 240 mm a tread needs.
    const stair = { version: 0, authoredRev: {}, provenance: { ifcGlobalId: "0Imported00000000000024", source: "ifc" }, id: "ifc-stair", kind: "architecture.stair", levelId: "L1", partition: { level: "Level 1", zone: "*", discipline: "architecture" }, start: { x: 0, y: 0 }, end: { x: 6440, y: 0 }, widthMm: 1100, risers: 24 };
    const start = twoLevels().head;
    const m = new Log({ ...start, elements: { ...start.elements, "ifc-stair": stair as unknown as BimElement } });
    const run = (end: number) => ({ type: "set_element_placement", elementId: "ifc-stair", placement: line({ x: 0, y: 3000 }, { x: end, y: 3000 }) });
    expect(stairGeometry(asStair(stair as unknown as BimElement)!, start.elements)?.risers).toBe(24);

    m.ok(run(5400));
    const moved = asStair(element(m.head, "ifc-stair"));
    const g = moved && stairGeometry(moved, m.head.elements);
    expect(g).toMatchObject({ risers: 24, treads: 23 });
    expect(g?.treadMm).toBeGreaterThanOrEqual(240);
    expect(moved).toMatchObject({ start: { x: 0, y: 3000 }, end: { y: 3000 }, risers: 24 });
  });

  it("keeps the saved zone, group, phases and source when a stair moves on its level", () => {
    const stamp = { version: 0, authoredRev: {}, provenance: { ifcGlobalId: "0Imported00000000000002", source: "ifc" } };
    const partition = { level: "Level 1", zone: "east-wing", discipline: "architecture" };
    const stair = { ...stamp, id: "zoned-stair", kind: "architecture.stair", levelId: "L1", partition, start: { x: 0, y: 0 }, end: { x: 6440, y: 0 }, widthMm: 1100, risers: 24 };
    const start = twoLevels().head;
    const m = new Log({ ...start, elements: { ...start.elements, "zoned-stair": stair as unknown as BimElement } });
    m.ok({ type: "create_group", groupId: "g-core", name: "Core" });
    m.ok({ type: "assign_elements_to_group", ids: ["zoned-stair"], groupId: "g-core" });
    m.ok({ type: "create_phase", phaseId: "ph-new", name: "New" });
    m.ok({ type: "set_element_phases", ids: ["zoned-stair"], phaseCreated: "ph-new" });

    m.ok({ type: "set_element_placement", elementId: "zoned-stair", placement: line({ x: 500, y: 0 }, { x: 6940, y: 0 }) });
    expect(element(m.head, "zoned-stair")).toMatchObject({ start: { x: 500, y: 0 }, end: { x: 6940, y: 0 }, partition, provenance: stamp.provenance, groupId: "g-core", phaseCreated: "ph-new", risers: 24 });
  });

  it("refuses, without a write, a kind whose add-on says nothing about moving it", () => {
    const PACK = definePack({ id: "zz", name: "ZZ screens", version: "1.0.0", kernel: "^1.11.0" }, [
      contribute(ELEMENT_KIND_POINT, [
        {
          kind: "zz.screen",
          label: "Screen",
          nature: "physical",
          create: {
            placements: ["line"],
            make: (input) => (input.placement.kind === "line" ? ({ id: input.id, kind: "zz.screen", levelId: input.levelId, start: input.placement.start, end: input.placement.end, version: 0, authoredRev: {} } as unknown as BimElement) : { refused: "A screen is drawn on a line" }),
          },
        },
      ]),
    ]);
    withPackSet(PackSet.create([PACK]), () => {
      const m = twoLevels();
      m.ok({ type: "create_element", elementId: "scr", kind: "zz.screen", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } } });
      const before = element(m.head, "scr");
      const revision = m.head.revision;
      expect(m.refused({ type: "set_element_placement", elementId: "scr", placement: line({ x: 0, y: 1000 }, { x: 3000, y: 1000 }) })).toBe(
        "The add-on that defines screens doesn't say how to move one; delete it and draw it again where you want it",
      );
      expect(m.head.revision).toBe(revision);
      expect(element(m.head, "scr")).toBe(before);
    });
    expect(kindRowFaceProblems("zz.x", { create: { placements: ["line"], make: () => null, relocate: 1 } })).toEqual(["element kind zz.x: create.relocate must be a function"]);
  });

  it.each(["flat", "shed"])("keeps %s openings through moves, nets area, and rejects invalid placements atomically", form => {
    const m = twoLevels();
    const outline = [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 4000 }, { x: 0, y: 4000 }];
    const hole = [{ x: 500, y: 500 }, { x: 1500, y: 500 }, { x: 1500, y: 1500 }, { x: 500, y: 1500 }];
    const roof = { type: "create_element", elementId: "roof-1", kind: "architecture.roof", levelId: "L2", values: { "architecture.roof_form": form, "architecture.slope_rise": form === "shed" ? 0.25 : 0 } };
    const move = { type: "set_element_placement", elementId: roof.elementId };
    const placement = { kind: "area", levelId: "L2", outline, vertical: "bottom", offsetMm: 0 };
    const invalid = [[hole, hole], [hole.map(v => ({ ...v, x: v.x - 500 }))], [hole.map(v => ({ ...v, y: v.y + 5000 }))], [[hole[0], hole[2], hole[1], hole[3]]]];
    const empty = m.head;
    for (const holes of invalid) expect(m.refused({ ...roof, placement: { kind: "area", outline, holes } })).toMatch(/hole/);
    expect(m.head).toBe(empty);
    m.ok({ ...roof, placement: { kind: "area", outline, holes: [hole] } });
    expect(measuredPlanRings(element(m.head, roof.elementId))?.netAreaMm2).toBe(19_000_000);
    const before = m.head;
    for (const holes of invalid) expect(m.refused({ ...move, placement: { ...placement, holes } })).toMatch(/hole/);
    expect(m.refused({ ...move, placement: { ...placement, outline: outline.slice(0, 3) } })).toMatch(/holes/);
    expect(m.head).toBe(before);
    const shift = (v: { x: number; y: number }) => ({ x: v.x + 2500, y: v.y - 700 });
    m.ok({ ...move, placement: { ...placement, outline: outline.map(shift) } });
    expect(asRoof(element(m.head, roof.elementId))?.holes).toEqual([hole.map(shift)]);
    m.ok({ ...move, placement: { ...placement, holes: [] } });
    expect(measuredPlanRings(element(m.head, roof.elementId))?.netAreaMm2).toBe(20_000_000);
  });

  it.each(["gable", "hip"])("refuses unsupported %s roof holes and span directions without affecting slab placement", (form) => {
    const m = twoLevels();
    const outline = [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 4000 }, { x: 0, y: 4000 }];
    const holes = [[{ x: 500, y: 500 }, { x: 1500, y: 500 }, { x: 1500, y: 1500 }, { x: 500, y: 1500 }]];
    const roof = { type: "create_element", elementId: "roof-1", kind: "architecture.roof", levelId: "L2", placement: { kind: "area", outline } };
    const withHole = { ...roof.placement, holes };
    const empty = m.head;
    const shaped = { ...roof, values: { "architecture.roof_form": form } };
    expect(m.refused({ ...shaped, placement: withHole })).toMatch(/cannot cut holes/);
    expect(m.refused({ ...roof, placement: { ...roof.placement, spanDirectionDeg: 0 } })).toMatch(/omit the span direction/);
    expect(m.head).toBe(empty);
    m.ok(shaped);
    const before = m.head;
    expect(m.refused({ type: "set_element_placement", elementId: "roof-1", placement: { ...withHole, levelId: "L2", offsetMm: 0, vertical: "bottom" } })).toMatch(/cannot cut holes/);
    expect(m.head).toBe(before);
    m.ok({ ...roof, kind: "slab", elementId: "slab-1", placement: { ...withHole, spanDirectionDeg: 0 }, size: { thicknessMm: 150 } });
    expect(element(m.head, "slab-1")).toMatchObject({ placement: { holes, spanDirectionDeg: 0 } });
  });

  it("refuses a collinear roof on create and move but accepts a triangle in either winding", () => {
    const m = twoLevels();
    const flat = [{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 1000, y: 0 }];
    const triangle = [flat[0]!, flat[2]!, { x: 500, y: 500 }];
    const create = (outline: typeof flat) => ({ type: "create_element", elementId: "roof-1", kind: "architecture.roof", levelId: "L2", placement: { kind: "area", outline } });
    const move = (outline: typeof flat) => ({ type: "set_element_placement", elementId: "roof-1", placement: { kind: "area", levelId: "L2", outline, offsetMm: 0, vertical: "bottom" } });
    const empty = m.head;
    expect(m.refused(create(flat))).toMatch(/no area/);
    expect(m.head).toBe(empty);
    m.ok(create(triangle));
    const before = m.head;
    expect(m.refused(move(flat))).toMatch(/no area/);
    expect(m.head).toBe(before);
    const shifted = triangle.map(({ x, y }) => ({ x: x + 100, y })).reverse();
    m.ok(move(shifted));
    expect(asRoof(element(m.head, "roof-1"))?.outline).toEqual(shifted);
  });

  it("refuses a level that isn't one before the add-on draws anything", () => {
    const m = twoLevels();
    const outline = [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 4000 }, { x: 0, y: 4000 }];
    m.ok({ type: "create_element", elementId: "roof-1", kind: "architecture.roof", levelId: "L2", placement: { kind: "area", outline } });
    const area = (levelId: string) => ({ type: "set_element_placement", elementId: "roof-1", placement: { kind: "area", levelId, outline, offsetMm: 0, vertical: "bottom" } });
    expect(m.refused(area("L9"))).toBe("A roof can't be placed on L9: it isn't a level in this model");
    expect(m.refused(area("roof-1"))).toBe("A roof can't be placed on roof-1: it isn't a level in this model");
    const holes = [[{ x: 0, y: 200 }, { x: 800, y: 200 }, { x: 800, y: 800 }, { x: 200, y: 800 }]];
    const before = m.head;
    expect(m.refused({ ...area("L2"), placement: { ...area("L2").placement, holes } })).toMatch(/hole/);
    expect(m.head).toBe(before);
    expect(element(m.head, "roof-1")).toMatchObject({ levelId: "L2" });
  });
  it.each(["creation", "rotation"])("checks the 100 mm minimum on the path stored after %s", (action) => {
    const m = twoLevels();
    const start = { x: 0, y: 0 };
    const end = { x: 7.584, y: 99.712 };
    // Exactly 100 mm before encoding, about 99.989 mm at the path's stored precision.
    expect(Math.hypot(end.x, end.y)).toBeCloseTo(100, 10);
    const create = (tip: typeof end, path: string) => ({
      type: "create_element", elementId: "rail-1", kind: "architecture.railing", levelId: "L1",
      placement: { kind: "line", start, end: tip }, values: { "architecture.railing_path": path },
    });
    if (action === "creation") {
      const empty = m.head;
      expect(m.refused(create(end, "0,0;100,0;7.6,99.7"))).toMatch(/at least 100 mm/);
      expect(m.head).toBe(empty);
      return;
    }

    m.ok(create({ x: 100, y: 0 }, "0,0;0,-1000;100,-1000;100,0"));
    const move = (tip: typeof end) => ({ type: "set_element_placement", elementId: "rail-1", placement: line(start, tip) });
    const before = m.head;
    expect(m.refused(move(end))).toMatch(/at least 100 mm/);
    expect(m.head).toBe(before);
    m.ok(move({ x: 0, y: 100 }));
    expect(asRailing(element(m.head, "rail-1"))?.end).toEqual({ x: 0, y: 100 });
  });

  it("refuses a railing move lost to path rounding but accepts a 0.1 mm shift", () => {
    const m = twoLevels();
    const path = "0,0;0,-1000;3000,-1000;3000,0";
    m.ok({ type: "create_element", elementId: "rail-1", kind: "architecture.railing", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } }, values: { "architecture.railing_path": path } });
    const shift = (dx: number) => ({ type: "set_element_placement", elementId: "rail-1", placement: line({ x: dx, y: 0 }, { x: 3000 + dx, y: 0 }) });
    const before = m.head;
    expect(m.refused(shift(0.04))).toMatch(/round back/);
    expect(m.head).toBe(before);

    const moved = m.ok(shift(0.1));
    const rail = asRailing(element(m.head, "rail-1"))!;
    expect(railingPath(rail)).toEqual([{ x: 0.1, y: 0 }, { x: 0.1, y: -1000 }, { x: 3000.1, y: -1000 }, { x: 3000.1, y: 0 }]);
    expect(rail.values?.["architecture.railing_path"]).toBe("0.1,0;0.1,-1000;3000.1,-1000;3000.1,0");

    const undone = m.ok({ type: "undo", revision: moved.revision });
    const restored = asRailing(element(m.head, "rail-1"))!;
    expect(railingPath(restored)).toEqual([{ x: 0, y: 0 }, { x: 0, y: -1000 }, { x: 3000, y: -1000 }, { x: 3000, y: 0 }]);
    expect(restored.values?.["architecture.railing_path"]).toBe(path);

    m.ok({ type: "undo", revision: undone.revision });
    const redone = asRailing(element(m.head, "rail-1"))!;
    expect(railingPath(redone)).toEqual(railingPath(rail));
    expect(redone.values?.["architecture.railing_path"]).toBe(rail.values?.["architecture.railing_path"]);
  });

  it("moves a railing drawn through several points as a whole", () => {
    const m = twoLevels();
    const path = "0,0;0,-1000;3000,-1000;3000,0";
    m.ok({ type: "create_element", elementId: "rail-1", kind: "architecture.railing", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } }, values: { "architecture.railing_path": path } });
    const pathOf = () => railingPath(asRailing(element(m.head, "rail-1"))!);

    // Moving only the far end by 1 mm changes the span. No rigid move can do that.
    const before = m.head;
    for (const x of [2999, 3001]) {
      expect(m.refused({ type: "set_element_placement", elementId: "rail-1", placement: line({ x: 0, y: 0 }, { x, y: 0 }) })).toMatch(/moves as a whole/);
      expect(m.head).toBe(before);
    }
    // A 1 mm nudge is still a move. Keep the saved string and flat points in sync.
    m.ok({ type: "set_element_placement", elementId: "rail-1", placement: line({ x: 1, y: 0 }, { x: 3001, y: 0 }) });
    expect(pathOf()).toEqual([{ x: 1, y: 0 }, { x: 1, y: -1000 }, { x: 3001, y: -1000 }, { x: 3001, y: 0 }]);
    expect(asRailing(element(m.head, "rail-1"))?.values?.["architecture.railing_path"]).toBe("1,0;1,-1000;3001,-1000;3001,0");

    m.ok({ type: "set_element_placement", elementId: "rail-1", placement: line({ x: 1000, y: 2000 }, { x: 4000, y: 2000 }) });
    expect(pathOf()).toEqual([{ x: 1000, y: 2000 }, { x: 1000, y: 1000 }, { x: 4000, y: 1000 }, { x: 4000, y: 2000 }]);
    expect(asRailing(element(m.head, "rail-1"))).toMatchObject({ start: { x: 1000, y: 2000 }, end: { x: 4000, y: 2000 } });

    m.ok({ type: "set_element_placement", elementId: "rail-1", placement: line({ x: 0, y: 0 }, { x: 0, y: 3000 }) });
    expect(pathOf()).toEqual([{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 3000 }, { x: 0, y: 3000 }]);

    expect(m.refused({ type: "set_element_placement", elementId: "rail-1", placement: line({ x: 0, y: 0 }, { x: 0, y: 5000 }) })).toBe(
      "A railing drawn through several points moves as a whole: give a start and end as far apart as its ends are now, or draw it again",
    );
    expect(pathOf()[3]).toEqual({ x: 0, y: 3000 });
  });
});
