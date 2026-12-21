/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { ARCHITECTURE_ADDON, installFirstPartyAddOns, STRUCTURAL_ADDON } from "@permitzip/bim-first-party";
import { HOST_VOID_POINT, measureVerticalFaceContact, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { to } from "@permitzip/bim-units";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { evaluateClashes, sliceAsModel, sliceModel } from "../src";

installFirstPartyAddOns();

const kind = "struct.column_head_contact";
const mark = { type: "struct.create_column_head_contact", id: "joint", columnId: "post", targetId: "rafter" };
const config = { types: ["junctions"], toleranceIn: 2 / 25.4 } as const;
const inspect = (model: ModelState) => evaluateClashes(model, config);
const measure = (m: ModelState) => measureVerticalFaceContact(m, m.elements.post!, m.elements.rafter!)!;

function post(rotationDeg = 0, widthMm = 80, depthMm = 120, position = { x: 0, y: 0 }) {
  const m = twoLevels();
  m.ok({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
  m.ok({ type: "create_element", kind: "column", elementId: "post", levelId: "L1",
    placement: { kind: "point", position, rotationDeg }, size: { widthMm, depthMm, heightMm: 1000 } });
  return m;
}

function roof(rise = 0.79, offset = 921, x0 = -40, form = "shed", rotationDeg = 0) {
  const m = post(rotationDeg);
  const outline = [{ x: x0, y: -100 }, { x: x0 + 80, y: -100 }, { x: x0 + 80, y: 100 }, { x: x0, y: 100 }];
  m.ok({ type: "create_element", elementId: "rafter", kind: "architecture.roof", levelId: "L1",
    placement: { kind: "area", outline }, size: { thicknessMm: 160 },
    values: { "architecture.base_offset_mm": offset, "architecture.roof_form": form,
      "architecture.slope_direction_deg": 90, "architecture.slope_rise": rise } });
  return m;
}

describe("explicit column head contact (#984)", () => {
  it("reports both 47.4 mm edges despite a flush centre, only when named", () => {
    const m = roof();
    const before = m.head.elements;
    expect(inspect(m.head)).toEqual([]);
    m.ok(mark);
    expect(m.head.elements.post).toEqual(before.post);
    expect(m.head.elements.rafter).toEqual(before.rafter);
    const findings = inspect(m.head);
    expect(findings).toHaveLength(2);
    expect(new Set(findings.map(f => f.id)).size).toBe(2);
    for (const [direction, sign] of [["gap", 1], ["overlap", -1]] as const) {
      const f = findings.find(item => item.message.includes(direction))!;
      expect(f).toMatchObject({ rule: kind, severity: "warning", elementIds: ["joint", "post", "rafter"] });
      expect(f.message).toMatch(/47\.4.*mm/);
      expect(f.message).toMatch(/tolerance 2/);
      expect(f.at.y_ft * 304.8).toBeCloseTo(sign * 60, 2);
      expect(f.at.z_ft * 304.8).toBeCloseTo(1000, 2);
    }
    expect(evaluateClashes(m.head, { ...config, toleranceIn: 47.4 / 25.4 })).toEqual([]);
    expect(evaluateClashes(m.head, { types: ["hard"] })).toEqual([]);
  });

  it("cannot prove contact with the 200 × 400 mm display placeholder of an unsized beam", () => {
    const m = post();
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 1400 });
    const placement = { kind: "line", start: { x: 0, y: -500 }, end: { x: 0, y: 500 } };
    m.ok({ type: "create_element", kind: "beam", elementId: "rafter", levelId: "L2", placement });
    m.ok(mark);
    expect(measure(m.head)).toBeNull();
    expect(inspect(m.head)).toMatchObject([{ subject: "joint/unknown" }]);
    m.ok({ type: "create_element_type", typeId: "rect", name: "200 × 400", forKinds: ["beam"], size: { widthMm: 200, depthMm: 400 } });
    m.ok({ type: "set_element_type", elementIds: ["rafter"], typeId: "rect" });
    expect(measure(m.head)?.coverage).toBe("full");
    expect(inspect(m.head)).toEqual([]);
  });

  it("checks a native beam using its section underside and follows cross-level edits", () => {
    const m = post();
    const line = { kind: "line", start: { x: 0, y: -500 }, end: { x: 0, y: 500 } };
    m.ok({ type: "create_element", kind: "beam", elementId: "rafter", levelId: "L2", placement: line,
      size: { widthMm: 80, depthMm: 160 } });
    m.ok({ type: "set_element_placement", elementId: "rafter", placement: { ...line, levelId: "L2",
      startOffsetMm: -3395, endOffsetMm: -2605, lateral: "center", vertical: "bottom" } });
    m.ok(mark);
    const result = measure(m.head);
    expect(result.coverage).toBe("full");
    expect(to(result.low!.distance, "mm")).toBeCloseTo(-47.4);
    expect(to(result.high!.distance, "mm")).toBeCloseTo(47.4);
    const touched = (id: string) => evaluateClashes(m.head, { ...config, scope: "touched" }, [id]);
    for (const id of ["post", "rafter", "L1", "L2", "joint"]) expect(touched(id)).toEqual(inspect(m.head));
    expect(touched("unrelated")).toEqual([]);
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 4100 });
    expect(touched("L2")).toEqual([expect.objectContaining({ message: expect.stringMatching(/gap.*147\.4/) })]);
  });

  it.each([[0, "full"], [40, "partial"]] as const)("reads a steel beam's underside at its bottom flange, %s mm off the post", (y, coverage) => {
    const m = post();
    const line = { kind: "line", start: { x: -500, y }, end: { x: 500, y } };
    m.ok({ type: "create_element_type", typeId: "w16", name: "W16x26", forKinds: ["beam"], values: { "struct.section": "W16x26" } });
    m.ok({ type: "create_element", kind: "beam", elementId: "rafter", levelId: "L2", classId: "struct.beam_steel", typeId: "w16", placement: line });
    // The flange is 139.7 mm wide. Its underside is 10 mm above the centre of the head and rises 80 mm over 1 m.
    m.ok({ type: "set_element_placement", elementId: "rafter", placement: { ...line, levelId: "L2",
      startOffsetMm: -3030, endOffsetMm: -2950, lateral: "center", vertical: "bottom" } });
    m.ok(mark);
    const result = measure(m.head);
    expect(result.coverage).toBe(coverage);
    expect(to(result.low!.distance, "mm")).toBeCloseTo(6.8);
    expect(to(result.high!.distance, "mm")).toBeCloseTo(13.2);
    expect(inspect(m.head).map(f => f.subject).sort()).toEqual(coverage === "full" ? ["joint/high"] : ["joint/coverage", "joint/high"]);
    expect(inspect(m.head).find(f => f.subject === "joint/high")!.message).toMatch(/gap of 13\.2 mm/);
  });

  it("refuses drawing fallbacks for a flush column head with an unresolved section", () => {
    const m = post();
    const line = { kind: "line", start: { x: -500, y: 0 }, end: { x: 500, y: 0 } };
    m.ok({ type: "create_element_type", typeId: "w16", name: "W16x26", forKinds: ["beam"], values: { "struct.section": "W16x26" } });
    m.ok({ type: "create_element", kind: "beam", elementId: "rafter", levelId: "L2", classId: "struct.beam_steel", typeId: "w16", placement: line });
    m.ok({ type: "set_element_placement", elementId: "rafter", placement: { ...line, levelId: "L2",
      startOffsetMm: -3000, endOffsetMm: -3000, lateral: "center", vertical: "bottom" } });
    m.ok(mark);
    const { rafter, post: column, w16 } = m.head.elements;
    if (rafter?.kind !== "beam" || column?.kind !== "column" || w16?.kind !== "element_type") throw new Error("missing members");
    // The 139.7 mm flange fully covers the 120 mm concrete head at 1000 mm.
    expect(inspect(m.head)).toEqual([]);
    const check = (changed: BimElement) => inspect({ ...m.head, elements: { ...m.head.elements, [changed.id]: changed } })
      .map(f => f.subject);
    for (const section of ["UNKNOWN", 0, false]) {
      const values = { "struct.section": section };
      expect(check({ ...w16, values })).toEqual(["joint/unknown"]);
      expect(check({ ...rafter, values })).toEqual(["joint/unknown"]);
    }
    expect(check({ ...column, classId: "struct.column_steel", material: "steel" })).toEqual(["joint/unknown"]);
    expect(check({ ...column, material: "future-material" })).toEqual(["joint/unknown"]);
    expect(check({ ...rafter, classId: "future.beam" })).toEqual(["joint/unknown"]);
  });

  it.each(["rectangular", "steel"])("does not use a drawing fallback for a %s beam with an unsupported placement", section => {
    const m = post();
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 1200 });
    const start = { x: -500, y: 0 }, end = { x: 500, y: 0 };
    const line = { kind: "line", start, end };
    m.ok({ type: "create_element", kind: "beam", elementId: "rafter", levelId: "L2", placement: line,
      ...(section === "steel" ? { classId: "struct.beam_steel", values: { "struct.section": "W16x26" } }
        : { size: { widthMm: 120, depthMm: 200 } }) });
    const place = (placement: object) => m.ok({ type: "set_element_placement", elementId: "rafter",
      placement: { levelId: "L2", lateral: "center", ...placement } });
    const flush = { ...line, startOffsetMm: -200, endOffsetMm: -200, vertical: "bottom" };
    place(flush);
    m.ok(mark);
    expect(inspect(m.head)).toEqual([]);
    // The path goes around the post. Its end-to-end chord would pass through it.
    const path = { kind: "path", start, offsetMm: 300, segments: [
      { kind: "line", to: { x: 0, y: 500 } }, { kind: "line", to: end },
    ] };
    for (const placement of [path, { ...flush, lateral: "left" }, { ...flush, lateral: "right" }, { ...flush, rollDeg: 90 }]) {
      place(placement);
      expect(inspect(m.head)).toMatchObject([{ subject: "joint/unknown" }]);
      expect(evaluateClashes(m.head, { ...config, scope: "touched" }, ["rafter"])).toEqual(inspect(m.head));
    }
    place(flush);
    expect(inspect(m.head)).toEqual([]);
  });

  it("does not treat the base of an inclined column as its head", () => {
    const m = roof(0, 1000, -40, "flat");
    m.ok(mark);
    expect(inspect(m.head)).toEqual([]);
    m.ok({ type: "set_element_placement", elementId: "post", placement: {
      kind: "line", levelId: "L1", start: { x: 0, y: 0 }, end: { x: 500, y: 0 },
      startOffsetMm: 0, endOffsetMm: 1000, lateral: "center", vertical: "bottom",
    } });
    expect(inspect(m.head)).toMatchObject([{ subject: "joint/unknown" }]);
  });

  it.each(["slab", "architecture.roof"])("declines a self-crossing %s outline even without holes", kind => {
    const m = post();
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 1200 });
    // These edges turn in the same direction but form a star, not a convex ring.
    const outline = [{ x: 0, y: -500 }, { x: 300, y: 400 }, { x: -500, y: -100 }, { x: 500, y: -100 }, { x: -300, y: 400 }];
    m.ok({ type: "create_element", kind, elementId: "rafter", placement: { kind: "area", outline }, size: { thicknessMm: 200 },
      ...(kind === "slab" ? { levelId: "L2" } : { levelId: "L1",
        values: { "architecture.base_offset_mm": 1000, "architecture.roof_form": "flat" } }) });
    m.ok(mark);
    expect(inspect(m.head)).toMatchObject([{ subject: "joint/unknown" }]);
  });

  it.each([30, 37.3, 61])("treats edges that meet at %s degrees as meeting, within the stored coordinate precision", (deg) => {
    // The post is 120 mm deep and the beam 120 mm wide on the same axis: two head edges lie on the beam's edges.
    const a = (deg * Math.PI) / 180, along = { x: Math.cos(a), y: Math.sin(a) }, side = { x: -along.y, y: along.x };
    const beam = (shift: number) => {
      const m = post(deg);
      const at = (t: number) => ({ x: along.x * t + side.x * shift, y: along.y * t + side.y * shift });
      const line = { kind: "line", start: at(-2000), end: at(2000) };
      m.ok({ type: "create_element", kind: "beam", elementId: "rafter", levelId: "L2", placement: line, size: { widthMm: 120, depthMm: 300 } });
      m.ok({ type: "set_element_placement", elementId: "rafter", placement: { ...line, levelId: "L2",
        startOffsetMm: -3000, endOffsetMm: -3000, lateral: "center", vertical: "bottom" } });
      m.ok(mark);
      return m.head;
    };
    const flush = beam(0);
    expect(measure(flush).coverage).toBe("full");
    expect(inspect(flush)).toEqual([]);
    // A real 1 mm overhang is still incomplete cover, and a beam beside the post covers nothing.
    expect(measure(beam(1)).coverage).toBe("partial");
    expect(inspect(beam(1)).map(f => f.subject)).toEqual(["joint/coverage"]);
    const beside = beam(120);
    expect(measure(beside)).toMatchObject({ coverage: "none", low: null, high: null });
    expect(inspect(beside).map(f => f.message)).toEqual([expect.stringMatching(/does not cover/)]);
  });

  it.each([
    ["full", { x: 1184.522, y: -1030.755 }, { x: -441.469, y: -1969.52 }, { x: 3022.633, y: 30.48 }],
    ["none", { x: 1520.237, y: 1923.01 }, { x: -898.714, y: 664.991 }, { x: 2565.388, y: 2664.991 }],
  ] as const)("reads coverage %s when the post and the beam are each rounded off one 30 degree line", (coverage, position, start, end) => {
    // The beam runs along the post's 120 mm face, at an off-grid point and off its midpoint.
    // Stored to 0.001 mm each, the edges meant to coincide lie more than 0.001 mm apart.
    const m = post(30, 80, 120, position);
    const line = { kind: "line", start, end };
    m.ok({ type: "create_element", kind: "beam", elementId: "rafter", levelId: "L2", placement: line, size: { widthMm: 120, depthMm: 300 } });
    m.ok({ type: "set_element_placement", elementId: "rafter", placement: { ...line, levelId: "L2",
      startOffsetMm: -3000, endOffsetMm: -3000, lateral: "center", vertical: "bottom" } });
    m.ok(mark);
    expect(measure(m.head).coverage).toBe(coverage);
    expect(inspect(m.head).map(f => f.subject)).toEqual(coverage === "full" ? [] : ["joint/coverage"]);
  });

  it.each(["missing", "covered"])("keeps a small %s triangle at a column corner", side => {
    // x+y=298.5 cuts 1.125 mm² off the head. The corner is 1.06 mm from the edge.
    const m = post(0, 300, 300);
    const a = { x: 500, y: -201.5 }, b = { x: -201.5, y: 500 };
    const outline = side === "missing"
      ? [{ x: -500, y: -500 }, { x: 500, y: -500 }, a, b, { x: -500, y: 500 }]
      : [a, { x: 500, y: 500 }, b];
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 1200 });
    m.ok({ type: "create_element", kind: "slab", elementId: "rafter", levelId: "L2",
      placement: { kind: "area", outline }, size: { thicknessMm: 200 } });
    m.ok(mark);
    const result = measure(m.head);
    expect(result.coverage).toBe("partial");
    if (side === "missing") expect(result.uncoveredPoint?.point).toEqual({ x: 150, y: 150 });
    expect(to(result.low!.distance, "mm")).toBeCloseTo(0);
    expect(inspect(m.head).map(f => f.subject)).toEqual(["joint/coverage"]);
  });

  it("measures a ridge inside the head and handles a rotated footprint", () => {
    const m = roof(0.5, 980, -40, "gable");
    m.ok(mark);
    const { low, high } = measure(m.head);
    expect(high!.point.y).toBeCloseTo(0);
    expect(to(high!.distance, "mm")).toBeCloseTo(30);
    expect(to(low!.distance, "mm")).toBeCloseTo(0);
    const rotated = roof(0.79, 921, -40, "shed", 90);
    rotated.ok(mark);
    expect(measure(rotated.head).coverage).toBe("partial");
    expect(to(measure(rotated.head).high!.distance, "mm")).toBeCloseTo(31.6);
  });

  it.each([[-10, "partial"], [40, "none"], [200, "none"]] as const)("checks coverage at x=%s without extending an underside", (x, coverage) => {
    const m = roof(0, 1000, x, "flat");
    m.ok(mark);
    expect(measure(m.head).coverage).toBe(coverage);
    expect(inspect(m.head)).toEqual([expect.objectContaining({ subject: "joint/coverage" })]);
    const marker = inspect(m.head)[0]!.at;
    expect(marker.z_ft * 304.8).toBeCloseTo(1000, 2);
    if (coverage === "partial") expect(marker.x_ft * 304.8).toBeCloseTo(-40, 2);
    if (coverage === "none") expect(measure(m.head)).toMatchObject({ low: null, high: null });
  });

  it("allows a deliberate clearance and a flush contact, without inferring one", () => {
    for (const clearanceMm of [0, 30]) {
      const m = roof(0, 1000 + clearanceMm, -40, "flat");
      m.ok({ ...mark, clearanceMm });
      expect(inspect(m.head)).toEqual([]);
    }
  });

  it("warns when a flush roof was removed before the column was built", () => {
    const m = roof(0, 1000, -40, "flat");
    m.ok(mark);
    expect(inspect(m.head)).toEqual([]);
    m.ok({ type: "set_element_phases", ids: ["rafter"], phaseCreated: "phase-existing", phaseDemolished: "phase-new" });
    const findings = inspect(m.head);
    expect(findings).toEqual([expect.objectContaining({
      elementIds: ["joint", "post", "rafter"], severity: "warning", message: expect.stringMatching(/never stand together/),
    })]);
    expect(evaluateClashes(m.head, { ...config, scope: "touched" }, ["rafter"])).toEqual(findings);
    // A temporary roof is present alongside the new column in this phase.
    m.ok({ type: "set_element_phases", ids: ["rafter"], phaseCreated: "phase-new", phaseDemolished: "phase-new" });
    expect(inspect(m.head)).toEqual([]);
  });

  it("does not prove a legacy slab flush using the last normalized storey name", () => {
    const m = post();
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 1230 });
    const outline = [{ x: -500, y: -500 }, { x: 500, y: -500 }, { x: 500, y: 500 }, { x: -500, y: 500 }];
    m.ok({ type: "create_element", kind: "slab", elementId: "rafter", levelId: "L2",
      placement: { kind: "area", outline }, size: { thicknessMm: 200 } });
    m.ok(mark);
    const legacy = (): ModelState => {
      const slab = m.head.elements.rafter;
      if (slab?.kind !== "slab") throw new Error("Missing slab");
      const copy = { ...slab, partition: { level: "Level 2", zone: "Z1", discipline: "structural" } };
      delete copy.placement;
      return { ...m.head, elements: { ...m.head.elements, rafter: copy } };
    };
    const gap = [{ subject: "joint/high", message: expect.stringMatching(/gap of 30 mm/) }];
    expect(inspect(legacy())).toMatchObject(gap);
    m.ok({ type: "create_level", levelId: "L3", name: "Level 02", elevationMm: 1200 });
    expect(inspect(m.head)).toMatchObject(gap);
    const ambiguous = legacy();
    expect(measureVerticalFaceContact(ambiguous, ambiguous.elements.post!, ambiguous.elements.rafter!)).toBeNull();
    expect(inspect(ambiguous)).toMatchObject([{ subject: "joint/unknown" }]);
    for (const id of ["L2", "L3"]) expect(evaluateClashes(ambiguous, { ...config, ids: [id] })).toEqual(inspect(ambiguous));
    const slice = sliceModel(ambiguous, { ids: ["post", "rafter", "joint", "L1", "L3"] });
    expect(() => evaluateClashes(sliceAsModel(slice), config, [], slice)).toThrow(/reads.levels/);

    // Renaming only the competitor removes it from the edited dependency list.
    const rename = m.ok({ type: "update_level", levelId: "L3", name: "Mezzanine" });
    const after = legacy();
    expect(inspect(after)).toMatchObject(gap);
    const touched = { ...config, scope: "touched" } as const;
    expect(evaluateClashes(after, touched, ["L3"], ambiguous)).toEqual(inspect(after));
    expect(evaluateClashes(after, touched, ["L3"], sliceModel(ambiguous, { all: true }))).toEqual(inspect(after));
    expect(evaluateClashes(after, touched, ["L3"], after)).toEqual([]);
    expect(evaluateClashes(after, { ...config, ids: ["L3"] })).toEqual([]);

    // Undo restores the competing storey. Replaying it must select the same joint again.
    const undo = m.ok({ type: "undo", revision: rename.revision });
    const restored = legacy();
    expect(inspect(restored)).toMatchObject([{ subject: "joint/unknown" }]);
    expect(evaluateClashes(restored, touched, ["L3"], after)).toEqual(inspect(restored));
    m.ok({ type: "undo", revision: undo.revision });
    const replayed = legacy();
    expect(inspect(replayed)).toMatchObject(gap);
    expect(evaluateClashes(replayed, touched, ["L3"], restored)).toEqual(inspect(replayed));
  });

  it("checks openings against the actual web and flange of a steel column", () => {
    const subjects = (x0: number, y0: number, y1: number) => {
      const m = twoLevels();
      m.ok({ type: "update_level", levelId: "L2", elevationMm: 1200 });
      m.ok({ type: "create_element", kind: "column", elementId: "post", levelId: "L1",
        classId: "struct.column_steel", material: "steel", values: { "struct.section": "W14x22" },
        placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 127, depthMm: 347.98, heightMm: 1000 } });
      const outline = [{ x: -500, y: -500 }, { x: 500, y: -500 }, { x: 500, y: 500 }, { x: -500, y: 500 }];
      const hole = [{ x: x0, y: y0 }, { x: 45, y: y0 }, { x: 45, y: y1 }, { x: x0, y: y1 }];
      m.ok({ type: "create_element", kind: "slab", elementId: "rafter", levelId: "L2",
        placement: { kind: "area", outline, holes: [hole] }, size: { thicknessMm: 200 } });
      m.ok(mark);
      return inspect(m.head).map(f => f.subject);
    };
    // W14x22 web edge x = 0.23 in / 2 = 2.921 mm. Inner flange y = (13.7 / 2 - 0.335) in = 165.481 mm.
    expect(subjects(4, -20, 20)).toEqual([]);
    expect(subjects(2, -20, 20)).toEqual(["joint/coverage"]);
    expect(subjects(20, 130, 164)).toEqual([]);
    expect(subjects(20, 130, 168)).toEqual(["joint/coverage"]);
  });

  it("finds missing material inside the head even when all four corners touch", () => {
    const m = post();
    const square = (r: number) => [{ x: -r, y: -r }, { x: r, y: -r }, { x: r, y: r }, { x: -r, y: r }];
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 1200 });
    m.ok({ type: "create_element", kind: "slab", elementId: "rafter", levelId: "L2",
      placement: { kind: "area", outline: square(1000), holes: [square(20)] }, size: { thicknessMm: 200 } });
    m.ok(mark);
    expect(inspect(m.head)).toEqual([expect.objectContaining({ subject: "joint/coverage" })]);
  });

  it("locates missing contact inside an off-centre slab hole, away from the supported post centre", () => {
    const m = post();
    const outline = [{ x: -500, y: -500 }, { x: 500, y: -500 }, { x: 500, y: 500 }, { x: -500, y: 500 }];
    const hole = [{ x: 10, y: 15 }, { x: 35, y: 15 }, { x: 35, y: 45 }, { x: 10, y: 45 }];
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 1200 });
    m.ok({ type: "create_element", kind: "slab", elementId: "rafter", levelId: "L2",
      placement: { kind: "area", outline, holes: [hole] }, size: { thicknessMm: 200 } });
    m.ok(mark);
    const findings = inspect(m.head);
    expect(findings).toMatchObject([{ subject: "joint/coverage" }]);
    const { x_ft, y_ft, z_ft } = findings[0]!.at;
    expect(x_ft * 304.8).toBeGreaterThan(10);
    expect(x_ft * 304.8).toBeLessThan(35);
    expect(y_ft * 304.8).toBeGreaterThan(15);
    expect(y_ft * 304.8).toBeLessThan(45);
    expect(z_ft * 304.8).toBeCloseTo(1000);
  });

  it("restricts explicit IDs to the selected contact and its actual inputs", () => {
    const m = post();
    for (const [suffix, x, gap] of [["", 0, 0], ["-other", 100000, 80]] as const) {
      const columnId = "post" + suffix, targetId = "rafter" + suffix;
      if (suffix) m.ok({ type: "create_element", kind: "column", elementId: columnId, levelId: "L1",
        placement: { kind: "point", position: { x, y: 0 } }, size: { widthMm: 80, depthMm: 120, heightMm: 1000 } });
      const line = { kind: "line", start: { x, y: -500 }, end: { x, y: 500 } };
      m.ok({ type: "create_element", kind: "beam", elementId: targetId, levelId: "L2",
        placement: line, size: { widthMm: 80, depthMm: 160 } });
      m.ok({ type: "set_element_placement", elementId: targetId, placement: { ...line, levelId: "L2",
        startOffsetMm: gap - 3000, endOffsetMm: gap - 3000, lateral: "center", vertical: "bottom" } });
      m.ok({ ...mark, id: "joint" + suffix, columnId, targetId });
    }
    const selected = (id: string) => evaluateClashes(m.head, { ...config, ids: [id] }).map(f => f.subject);
    for (const id of ["post", "rafter", "joint"]) expect(selected(id)).toEqual([]);
    for (const id of ["post-other", "rafter-other", "joint-other", "L2"]) expect(selected(id)).toEqual(["joint-other/high"]);
  });

  it("rechecks the original slab after a hosted cut leaves it", () => {
    const m = post();
    const outline = [{ x: -500, y: -500 }, { x: 500, y: -500 }, { x: 500, y: 500 }, { x: -500, y: 500 }];
    m.ok({ type: "update_level", levelId: "L2", elevationMm: 1230 });
    m.ok({ type: "create_element", kind: "slab", elementId: "rafter", levelId: "L2",
      placement: { kind: "area", outline }, size: { thicknessMm: 200 } });
    m.ok(mark);
    const pack = definePack({ id: "zz", name: "Shaft", version: "1.0.0", kernel: "^" + PACK_CONTRACT_VERSION }, [
      contribute(HOST_VOID_POINT, [{ kind: "zz.shaft", label: "Shaft", hostKinds: ["slab"], voidOf: () => null }]),
    ]);
    const withCut = (hostId: string) => ({ ...m.head, elements: { ...m.head.elements,
      shaft: { kind: "zz.shaft", id: "shaft", version: 1, authoredRev: {}, hostId } as unknown as BimElement } });
    const before = withCut("rafter");
    const spec = { ...config, scope: "touched" } as const;
    withPackSet(PackSet.create([ARCHITECTURE_ADDON, STRUCTURAL_ADDON, pack]), () => {
      expect(inspect(before)).toMatchObject([{ subject: "joint/unknown" }]);
      const expected = inspect(m.head);
      expect(expected).toMatchObject([{ subject: "joint/high", message: expect.stringMatching(/gap of 30 mm/) }]);
      expect(evaluateClashes(m.head, spec, ["shaft"], before)).toEqual(expected);
      expect(evaluateClashes(withCut("other"), spec, ["shaft"], sliceModel(before, { all: true }))).toEqual(expected);
      expect(evaluateClashes(m.head, spec, ["shaft"], withCut("other"))).toEqual([]);
    });
  });

  it("reports an unavailable level instead of inferring a height or using a stale one", () => {
    const m = roof();
    m.ok(mark);
    const elements = { ...m.head.elements };
    delete elements.L1;
    expect(inspect({ ...m.head, elements })).toEqual([expect.objectContaining({ subject: "joint/unknown" })]);
  });

  it("reports a missing column and stops checking once the contact itself is deleted", () => {
    const m = roof();
    m.ok(mark);
    m.ok({ type: "delete_elements", ids: ["post"], policy: "disconnect" });
    expect(inspect(m.head)).toEqual([expect.objectContaining({ subject: "joint/missing" })]);
    m.ok({ type: "delete_elements", ids: ["joint"], policy: "disconnect" });
    expect(inspect(m.head)).toEqual([]);
  });

  it("distinguishes an incomplete read from a deleted target", () => {
    const m = roof();
    m.ok(mark);
    const slice = sliceModel(m.head, { levels: true, kinds: [kind, "column"] });
    expect(() => evaluateClashes(sliceAsModel(slice), config, [], slice)).toThrow(/rafter.*reads.ids/);
    const full = sliceModel(m.head, { levels: true, kinds: [kind, "column", "architecture.roof"] });
    expect(evaluateClashes(sliceAsModel(full), config, [], full)).toEqual(inspect(m.head));
    m.ok({ type: "delete_elements", ids: ["rafter"], policy: "disconnect" });
    expect(evaluateClashes(m.head, { ...config, scope: "touched" }, ["rafter"])).toEqual([
      expect.objectContaining({ subject: "joint/missing", elementIds: ["joint", "post", "rafter"] }),
    ]);
  });

  it("refuses a wrong kind and a negative clearance", () => {
    const m = roof();
    expect(m.submit({ ...mark, targetId: "post" }).ok).toBe(false);
    expect(m.submit({ ...mark, clearanceMm: -1 }).ok).toBe(false);
  });
});
