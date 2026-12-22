/**
 * @jest-environment node
 *
 * Base plate and anchor rod assemblies (`struct.anchor_assembly`): one stored
 * record that plans, sections, 3D, two schedules and the checks all read. Every
 * size, length and embedment here is typed by the test, as it would be by a
 * modeler; nothing is designed. Hand checks (mm):
 *
 *   Plate 400 x 300 x 25 with four 22 holes: 400*300*25 - 4*pi/4*22^2*25 = 3,000,000 - 38,013.27
 *     = 2,961,986.73 mm3 = 2.96199e-3 m3, at 7850 kg/m3 = 23.2516 kg.
 *   A 2 x 2 pattern at 250 x 150 spacing on the plate centre: (+-125, +-75).
 *   The same plate turned 90 degrees at (1000, 2000): plate (x, y) -> (1000 - y, 2000 + x).
 */
import { buildRowSet } from "@permitzip/bim-kernel/schedules";
import { buildViewScene, canonicalJson, evaluateScheduleV2, fieldProviderRegistry, measureElement, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { Log, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import {
  ANCHOR_ASSEMBLY_BODY,
  ANCHOR_ASSEMBLY_PLAN_GRAPHICS,
  ANCHOR_KEYS,
  ANCHOR_ROD_SCHEDULE,
  ANCHOR_REVIEW_RULE,
  BASE_PLATE_SCHEDULE,
  allAnchorFindings,
  anchorAssemblyFindings,
  encodePattern,
  encodeRods,
  parsePattern,
  parseRods,
  plateNetVolumeMm3,
  plateToPlan,
  readAnchorAssembly,
  rectangularPattern,
  rodProjectionMm,
  type AnchorAssemblyInput,
  type RodPoint,
} from "../src";

beforeAll(() => installFirstPartyAddOns());

const good = (over: Partial<AnchorAssemblyInput> = {}): AnchorAssemblyInput => ({
  plateWidthMm: 400, plateDepthMm: 300, plateThicknessMm: 25, holeDiameterMm: 22, rodDiameterMm: 19.05,
  rodLengthMm: 450, rodEmbedmentMm: 300,
  rods: [{ x: -125, y: -75 }, { x: 125, y: -75 }, { x: -125, y: 75 }, { x: 125, y: 75 }],
  ...over,
});
const codes = (a: AnchorAssemblyInput, severity?: "error" | "warning") => anchorAssemblyFindings(a).filter((f) => !severity || f.severity === severity).map((f) => f.code);

describe("geometry validation", () => {
  it("accepts a plain rectangular assembly with no findings", () => {
    expect(anchorAssemblyFindings(good())).toEqual([]);
  });

  it.each([
    ["plateWidthMm", 0, "plate-width"],
    ["plateWidthMm", -400, "plate-width"],
    ["plateDepthMm", Number.NaN, "plate-depth"],
    ["plateThicknessMm", Number.POSITIVE_INFINITY, "plate-thickness"],
    ["plateThicknessMm", undefined, "plate-thickness"],
    ["rodDiameterMm", 0, "rod-diameter"],
    ["holeDiameterMm", -1, "hole-diameter"],
    ["rodLengthMm", 0, "rod-length"],
    ["rodEmbedmentMm", 0, "rod-embedment"],
  ] as const)("refuses %s = %s", (key, value, code) => {
    expect(codes(good({ [key]: value }), "error")).toContain(code);
  });

  it("refuses a hole smaller than its rod, and allows an exact fit", () => {
    expect(codes(good({ holeDiameterMm: 19 }), "error")).toContain("hole-smaller-than-rod");
    expect(codes(good({ holeDiameterMm: 19.05 }), "error")).toEqual([]);
  });

  it("describes the same overlong embedment in the project display units", () => {
    const input = good({ rodEmbedmentMm: 508, rodLengthMm: 457.2 });
    const warning = (units: "metric" | "imperial") =>
      anchorAssemblyFindings(input, units).find(f => f.code === "embedment-exceeds-length")?.message;
    expect(warning("metric")).toContain("508");
    expect(warning("imperial")).toContain("20");
    expect(warning("imperial")).not.toContain("mm");
  });

  it("refuses embedment longer than the rod, allows equal, and says nothing projects then", () => {
    expect(codes(good({ rodEmbedmentMm: 451 }), "error")).toEqual(["embedment-exceeds-length"]);
    const equal = anchorAssemblyFindings(good({ rodEmbedmentMm: 450 }));
    expect(equal.map((f) => [f.code, f.severity])).toEqual([["no-projection", "warning"]]);
  });

  it("warns when the rod projects less than the plate is thick", () => {
    const f = anchorAssemblyFindings(good({ rodEmbedmentMm: 440 }));
    expect(f.map((x) => [x.code, x.severity])).toEqual([["rod-short-of-plate", "warning"]]);
  });

  it("refuses a rod centre off the plate and a hole that runs past the edge, and allows a hole tangent to it", () => {
    expect(codes(good({ rods: [{ x: 201, y: 0 }] }), "error")).toEqual(["rod-outside-plate"]);
    expect(codes(good({ rods: [{ x: 195, y: 0 }] }), "error")).toEqual(["rod-hole-breaks-edge"]);
    // 200 - 11 = 189: the hole just touches the edge.
    expect(codes(good({ rods: [{ x: 189, y: 0 }] }), "error")).toEqual([]);
    expect(codes(good({ rods: [{ x: 0, y: -141 }] }), "error")).toEqual(["rod-hole-breaks-edge"]);
  });

  it("refuses duplicate coordinates, overlapping rods and overlapping holes, naming the rods", () => {
    const dup = anchorAssemblyFindings(good({ rods: [{ x: 0, y: 0 }, { x: 0, y: 0 }] }));
    expect(dup).toEqual([expect.objectContaining({ code: "duplicate-rod", rods: [0, 1] })]);
    expect(codes(good({ rods: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }), "error")).toEqual(["rods-overlap"]);
    // 21 mm apart: rods (19.05) clear each other but their 22 mm holes do not.
    expect(codes(good({ rods: [{ x: 0, y: 0 }, { x: 21, y: 0 }] }), "error")).toEqual(["holes-overlap"]);
    expect(codes(good({ rods: [{ x: 0, y: 0 }, { x: 22, y: 0 }] }), "error")).toEqual([]);
  });

  it("flags a stated count that does not match the list, and a pattern that does not", () => {
    expect(codes(good({ declaredCount: 6 }), "error")).toEqual(["count-mismatch"]);
    expect(codes(good({ declaredCount: 4 }), "error")).toEqual([]);
    expect(codes(good({ pattern: { kind: "rectangular", nx: 3, ny: 2, spacingXMm: 100, spacingYMm: 100 } }), "error")).toEqual(["pattern-mismatch"]);
  });

  it("refuses no rods, an unreadable list and a non-finite coordinate", () => {
    expect(codes(good({ rods: [] }), "error")).toEqual(["no-rods"]);
    expect(codes(good({ rods: null }), "error")).toEqual(["rods-unreadable"]);
    expect(codes(good({ rods: [{ x: Number.NaN, y: 0 }] }), "error")).toEqual(["rod-coordinate"]);
  });
});

describe("rectangular patterns", () => {
  it("centres a 2 x 2 pattern from spacings", () => {
    const r = rectangularPattern(400, 300, { nx: 2, ny: 2, spacingXMm: 250, spacingYMm: 150 });
    expect(r.findings).toEqual([]);
    expect(r.rods).toEqual([{ x: -125, y: -75 }, { x: 125, y: -75 }, { x: -125, y: 75 }, { x: 125, y: 75 }]);
  });

  it("derives the spacing from edge distances", () => {
    const r = rectangularPattern(400, 300, { nx: 3, ny: 2, edgeXMm: 50, edgeYMm: 60 });
    expect(r.findings).toEqual([]);
    expect(r.rods.map((p) => p.x)).toEqual([-150, 0, 150, -150, 0, 150]);
    expect(r.rods.map((p) => p.y)).toEqual([-90, -90, -90, 90, 90, 90]);
    expect(r.pattern).toEqual({ kind: "rectangular", nx: 3, ny: 2, spacingXMm: 150, spacingYMm: 180 });
  });

  it("accepts a spacing and an edge distance that agree and refuses ones that do not", () => {
    expect(rectangularPattern(400, 300, { nx: 2, ny: 1, spacingXMm: 300, edgeXMm: 50 }).findings).toEqual([]);
    const bad = rectangularPattern(400, 300, { nx: 2, ny: 1, spacingXMm: 250, edgeXMm: 50 });
    expect(bad.findings.map((f) => f.code)).toEqual(["pattern-mismatch"]);
    expect(bad.rods).toEqual([]);
  });

  it("refuses non-integer or zero counts, a missing spacing and a zero spacing", () => {
    expect(rectangularPattern(400, 300, { nx: 0, ny: 1 }).findings.map((f) => f.code)).toEqual(["pattern-count"]);
    expect(rectangularPattern(400, 300, { nx: 1.5, ny: 1 }).findings.map((f) => f.code)).toEqual(["pattern-count"]);
    expect(rectangularPattern(400, 300, { nx: 2, ny: 1 }).findings.map((f) => f.code)).toEqual(["pattern-incomplete"]);
    expect(rectangularPattern(400, 300, { nx: 2, ny: 1, spacingXMm: 0 }).findings.map((f) => f.code)).toContain("pattern-spacing");
  });

  it("puts a single rod on the centre line and refuses an edge distance that contradicts it", () => {
    expect(rectangularPattern(400, 300, { nx: 1, ny: 1 }).rods).toEqual([{ x: 0, y: 0 }]);
    expect(rectangularPattern(400, 300, { nx: 1, ny: 1, edgeXMm: 50 }).findings.map((f) => f.code)).toEqual(["pattern-mismatch"]);
  });
});

describe("rotation and placement math", () => {
  it("turns the plate frame about the plate centre, counter-clockwise from east", () => {
    const p = plateToPlan({ x: 1000, y: 2000 }, 90, { x: 125, y: 75 });
    expect(p.x).toBeCloseTo(1000 - 75, 9);
    expect(p.y).toBeCloseTo(2000 + 125, 9);
    const q = plateToPlan({ x: 1000, y: 2000 }, 0, { x: 125, y: 75 });
    expect(q).toEqual({ x: 1125, y: 2075 });
    const r = plateToPlan({ x: 0, y: 0 }, 30, { x: 100, y: 0 });
    expect(r.x).toBeCloseTo(100 * Math.cos(Math.PI / 6), 9);
    expect(r.y).toBeCloseTo(50, 9);
  });
});

/** An assembly on Level 1 (floor 0), 2 x 2 rods, plate underside at 100 above the floor. */
function model(over: { readonly rotationDeg?: number; readonly at?: { x: number; y: number }; readonly values?: Record<string, number | string> } = {}): Log {
  const m = twoLevels("anchor");
  const rods: readonly RodPoint[] = [{ x: -125, y: -75 }, { x: 125, y: -75 }, { x: -125, y: 75 }, { x: 125, y: 75 }];
  m.ok({
    type: "create_element", elementId: "ab1", levelId: "L1", kind: "component", category: "anchorage", classId: "struct.anchor_assembly",
    placement: { kind: "point", position: over.at ?? { x: 1000, y: 2000 }, rotationDeg: over.rotationDeg ?? 0 }, baseOffsetMm: 100,
    size: { widthMm: 400, depthMm: 300 },
    values: {
      mark: "BP1", [ANCHOR_KEYS.rodMark]: "AR1", [ANCHOR_KEYS.plateThickness]: 25, [ANCHOR_KEYS.holeDiameter]: 22, [ANCHOR_KEYS.rodDiameter]: 19.05,
      [ANCHOR_KEYS.rodLength]: 450, [ANCHOR_KEYS.rodEmbedment]: 300, [ANCHOR_KEYS.rods]: encodeRods(rods), [ANCHOR_KEYS.rodCount]: 4,
      [ANCHOR_KEYS.pattern]: encodePattern({ kind: "rectangular", nx: 2, ny: 2, spacingXMm: 250, spacingYMm: 150 }),
      ...over.values,
    },
  });
  return m;
}
const bodyOf = (m: Log, id = "ab1") => ANCHOR_ASSEMBLY_BODY.solids(m.head.elements[id]!, { elements: m.head.elements, floorMm: 0 } as Parameters<typeof ANCHOR_ASSEMBLY_BODY.solids>[1]);

describe("plan, section and 3D geometry come from the stored record", () => {
  it("builds a plate prism and one prism per rod, with the stored elevations", () => {
    const parts = bodyOf(model({ rotationDeg: 90 }))!;
    expect(parts).toHaveLength(2);
    const plate = parts[0]!.shape;
    if (plate.form !== "prism") throw new Error("plate is a prism");
    expect([plate.z0, plate.z1]).toEqual([100, 125]);
    // Turned 90 degrees at (1000, 2000): the 400 x 300 plate becomes 300 wide, 400 deep in plan.
    const xs = plate.outline.map((p) => p.x);
    const ys = plate.outline.map((p) => p.y);
    expect(Math.min(...xs)).toBeCloseTo(850, 6);
    expect(Math.max(...xs)).toBeCloseTo(1150, 6);
    expect(Math.min(...ys)).toBeCloseTo(1800, 6);
    expect(Math.max(...ys)).toBeCloseTo(2200, 6);
    const rods = parts[1]!.shape;
    if (rods.form !== "prisms") throw new Error("rods are prisms");
    expect(rods.blocks).toHaveLength(4);
    // Embedment 300 below the bearing surface at 100; length 450 overall.
    expect(rods.blocks.map((b) => [b.z0, b.z1])).toEqual(Array(4).fill([-200, 250]));
    const centre = (b: (typeof rods.blocks)[number]) => ({ x: b.outline.reduce((s, p) => s + p.x, 0) / b.outline.length, y: b.outline.reduce((s, p) => s + p.y, 0) / b.outline.length });
    // Rod (125, 75) at 90 degrees: (1000 - 75, 2000 + 125).
    expect(centre(rods.blocks[3]!).x).toBeCloseTo(925, 6);
    expect(centre(rods.blocks[3]!).y).toBeCloseTo(2125, 6);
    const r = Math.hypot(rods.blocks[0]!.outline[0]!.x - centre(rods.blocks[0]!).x, rods.blocks[0]!.outline[0]!.y - centre(rods.blocks[0]!).y);
    expect(r).toBeCloseTo(19.05 / 2, 9);
  });

  it("draws no body for a plate that is not sized, rather than a guess", () => {
    expect(bodyOf(model({ values: { [ANCHOR_KEYS.plateThickness]: 0 } }))).toBeNull();
  });

  it("draws plan graphics: the plate outline, a hole and a filled rod each, and a tag", () => {
    const m = model();
    const gfx = ANCHOR_ASSEMBLY_PLAN_GRAPHICS.planGraphics(m.head.elements["ab1"]!, { elements: m.head.elements, scale: 48, discipline: "structure", unitSystem: "imperial", detail: "medium", drawing: "view", lookingUp: false, levelId: "L1", connectedTo: () => null })!;
    expect(gfx.filter((g) => g.form === "polyline" && g.pen === "medium" && !g.fill)).toHaveLength(1);
    expect(gfx.filter((g) => g.form === "arc")).toHaveLength(4);
    expect(gfx.filter((g) => g.form === "polyline" && g.fill)).toHaveLength(4);
    expect(gfx.filter((g) => g.form === "tag_place").map((g) => (g as { text?: string }).text)).toEqual(["BP1", expect.stringMatching(/^\(4\) .*RODS$/)]);
  });

  it("cuts the rods and the plate in a section view", () => {
    const m = model();
    // A cut along y = 2075 through the two rods at (+-125, +75) of the unturned plate, looking north.
    m.ok({ type: "create_view", viewId: "sec", name: "Through rods", viewType: "section", crop: { min: { x: 700, y: -500 }, max: { x: 1300, y: 500 } },
      props: { scale: 10, cropView: true, section: { start: { x: 700, y: 2075 }, end: { x: 1300, y: 2075 }, direction: 1, depthMm: 200 } } });
    const scene = buildViewScene(m.head, "sec").scene;
    const fills = scene.primitives.filter((p) => p.kind === "fill");
    // The plate cut plus the two rods cut.
    expect(fills.length).toBeGreaterThanOrEqual(3);
  });
});

describe("quantities are geometry only", () => {
  it("withholds net volume and mass for missing or invalid holes without losing the plate count", () => {
    expect(plateNetVolumeMm3(good({ holeDiameterMm: undefined }))).toBeNull();
    expect(plateNetVolumeMm3(good({ rods: null }))).toBeNull();
    expect(plateNetVolumeMm3(good({ rods: [{ x: 0, y: 0 }, { x: 21, y: 0 }] }))).toBeNull();
    expect(plateNetVolumeMm3(good({ rods: [{ x: 195, y: 0 }] }))).toBeNull();
    const { elements } = model().head;
    const el = elements["ab1"]!;
    if (el.kind !== "component") throw new Error("expected assembly");
    const edited = { ...el, values: { ...el.values, [ANCHOR_KEYS.holeDiameter]: 0 } };
    const q = measureElement({ ...elements, [el.id]: edited }, edited)!.values;
    expect(q["qto.count"]).toBe(1);
    expect(q["qto.volume"]).toBeUndefined();
    expect(q["qto.mass"]).toBeUndefined();
  });

  it("nets the holes out of the plate volume and weighs it at nominal steel density", () => {
    const a = readAnchorAssembly(model().head.elements["ab1"]!)!;
    const expected = 400 * 300 * 25 - 4 * (Math.PI / 4) * 22 * 22 * 25;
    expect(plateNetVolumeMm3(a)).toBeCloseTo(expected, 6);
    const q = measureElement(model().head.elements, model().head.elements["ab1"]!)!.values;
    expect(q["qto.volume"]).toBeCloseTo(expected / 1e9, 12);
    expect(q["qto.mass"]).toBeCloseTo((expected / 1e9) * 7850, 9);
    expect(q["qto.mass"]).toBeCloseTo(23.2516, 3);
    expect(q["qto.count"]).toBe(1);
    expect(rodProjectionMm(a)).toBe(150);
  });
});

const rowsOf = (state: ModelState, def: typeof ANCHOR_ROD_SCHEDULE) => {
  const rows = buildRowSet(state, def, { viewId: "q", revision: state.revision, registry: fieldProviderRegistry() });
  return evaluateScheduleV2(rows, def, "imperial");
};
const cell = (res: ReturnType<typeof rowsOf>, path: string, row = 0) => res.rows[row]![res.columnIds.indexOf(path)];

describe("the two schedules read the same assemblies live", () => {
  it("lists the anchor rods and the base plate separately, with the stored values", () => {
    const m = model();
    const rods = rowsOf(m.head, ANCHOR_ROD_SCHEDULE);
    expect(rods.elementIds.flat()).toEqual(["ab1"]);
    expect(cell(rods, "anchor.rod_mark")).toBe("AR1");
    expect(cell(rods, "anchor.rod_count")).toBe("4");
    expect(cell(rods, "anchor.rod_diameter")).toBe(`0'-0 3/4"`);
    expect(cell(rods, "anchor.rod_length")).toBe(`1'-5 11/16"`);
    expect(cell(rods, "anchor.rod_embedment")).toBe(`0'-11 13/16"`);
    expect(cell(rods, "anchor.rod_projection")).toBe(`0'-5 7/8"`);
    expect(cell(rods, "anchor.check")).toBe("Geometry OK");
    const plates = rowsOf(m.head, BASE_PLATE_SCHEDULE);
    expect(cell(plates, "mark")).toBe("BP1");
    expect(cell(plates, "plate.width")).toBe(`1'-3 3/4"`);
    expect(cell(plates, "plate.thickness")).toBe(`0'-1"`);
    expect(cell(plates, "plate.hole_diameter")).toBe(`0'-0 7/8"`);
    // 2,961,986.7 mm3 = 180.76 in3; 23.25 kg = 51.3 lb.
    expect(cell(plates, "plate.volume")).toBe("180.8 in³");
    expect(cell(plates, "plate.weight")).toBe("51 lb");
  });

  it("updates a row when a value is edited, and when an assembly is added or removed", () => {
    const m = model();
    m.ok({ type: "set_element_values", elementIds: ["ab1"], values: { [ANCHOR_KEYS.rodLength]: 600, [ANCHOR_KEYS.plateThickness]: 32 } });
    // 600 - 300 = 300 mm; a 32 mm plate is 1 1/4 in.
    expect(cell(rowsOf(m.head, ANCHOR_ROD_SCHEDULE), "anchor.rod_projection")).toBe(`0'-11 13/16"`);
    expect(cell(rowsOf(m.head, BASE_PLATE_SCHEDULE), "plate.thickness")).toBe(`0'-1 1/4"`);
    m.ok({ type: "create_element", elementId: "ab2", levelId: "L1", kind: "component", category: "anchorage", classId: "struct.anchor_assembly",
      placement: { kind: "point", position: { x: 5000, y: 0 }, rotationDeg: 0 }, size: { widthMm: 300, depthMm: 300 },
      values: { mark: "BP2", [ANCHOR_KEYS.plateThickness]: 20, [ANCHOR_KEYS.holeDiameter]: 20, [ANCHOR_KEYS.rodDiameter]: 16, [ANCHOR_KEYS.rodLength]: 300, [ANCHOR_KEYS.rodEmbedment]: 200, [ANCHOR_KEYS.rods]: encodeRods([{ x: 0, y: 0 }]) } });
    expect(rowsOf(m.head, BASE_PLATE_SCHEDULE).elementIds.flat().sort()).toEqual(["ab1", "ab2"]);
    m.ok({ type: "delete_elements", ids: ["ab1"], policy: "disconnect" });
    expect(rowsOf(m.head, BASE_PLATE_SCHEDULE).elementIds.flat()).toEqual(["ab2"]);
  });

  it("shows a live check status that follows the geometry", () => {
    const m = model();
    m.ok({ type: "set_element_values", elementIds: ["ab1"], values: { [ANCHOR_KEYS.rodEmbedment]: 900 } });
    expect(cell(rowsOf(m.head, ANCHOR_ROD_SCHEDULE), "anchor.check")).toBe("Geometry: 1 error");
  });
});

describe("references are plain ids of any class", () => {
  it("names a column and any supporting element, warns when the plate overhangs it and errors on a missing one", () => {
    const m = model({ values: { [ANCHOR_KEYS.column]: "col1", [ANCHOR_KEYS.support]: "ped1" } });
    const els = () => m.head.elements as Record<string, BimElement>;
    // No such elements yet: both references are errors.
    expect(allAnchorFindings(els()["ab1"]!, els()).filter((f) => f.code === "reference-missing")).toHaveLength(2);
    m.ok({ type: "create_element", elementId: "col1", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 1000, y: 2000 }, rotationDeg: 0 }, size: { widthMm: 200, depthMm: 200 } });
    // A pedestal of any class: here a plain component, 380 wide against a 400 plate.
    m.ok({ type: "create_element", elementId: "ped1", levelId: "L1", kind: "component", category: "pedestal", placement: { kind: "point", position: { x: 1000, y: 2000 }, rotationDeg: 0 }, size: { widthMm: 380, depthMm: 500 } });
    const f = allAnchorFindings(els()["ab1"]!, els());
    expect(f.map((x) => [x.code, x.severity])).toEqual([["plate-exceeds-support", "warning"]]);
    expect(f[0]!.message).toMatch(/10 mm/);
    // Wide enough: no finding at all.
    m.ok({ type: "delete_elements", ids: ["ped1"], policy: "disconnect" });
    m.ok({ type: "create_element", elementId: "ped1", levelId: "L1", kind: "component", category: "pedestal", placement: { kind: "point", position: { x: 1000, y: 2000 }, rotationDeg: 0 }, size: { widthMm: 450, depthMm: 450 } });
    expect(allAnchorFindings(els()["ab1"]!, els())).toEqual([]);
  });

  it("checks plate corners against the actual radius of a type-defined round pedestal", () => {
    const m = model({ values: { [ANCHOR_KEYS.support]: "ped1" } });
    m.ok({ type: "create_element_type", typeId: "pier-type", name: "Round pier", forKinds: ["component"],
      values: { "struct.pedestal_height_mm": 900, "struct.pedestal_shape": "round" } });
    m.ok({ type: "create_element", elementId: "ped1", typeId: "pier-type", levelId: "L1", kind: "component",
      category: "pedestal", classId: "struct.pedestal", placement: { kind: "point", position: { x: 1000, y: 2000 } },
      size: { widthMm: 450, depthMm: 450 } });
    // Each corner of a centred 400 by 300 plate is 250 mm from the centre, 25 mm beyond the concrete.
    const plate = m.head.elements["ab1"]!;
    const findings = allAnchorFindings(plate, m.head.elements);
    expect(findings).toMatchObject([{ code: "plate-exceeds-support", severity: "warning", message: expect.stringContaining("25 mm") }]);
    expect(cell(rowsOf(m.head, ANCHOR_ROD_SCHEDULE), "anchor.check")).toBe("Geometry: 1 warning");
    expect(ANCHOR_REVIEW_RULE.dependencyIds!(m.head, plate)).toContain("pier-type");
    m.ok({ type: "set_element_values", elementIds: ["ped1"], values: { "struct.pedestal_shape": "rectangular" } });
    expect(allAnchorFindings(plate, m.head.elements)).toEqual([]);
  });

  it("measures a turned plate against a turned pedestal", () => {
    const m = model({ rotationDeg: 45, values: { [ANCHOR_KEYS.support]: "ped1" } });
    // A 400 x 300 plate turned 45 degrees needs 495 x 495 of axis-aligned pedestal; 460 is short.
    m.ok({ type: "create_element", elementId: "ped1", levelId: "L1", kind: "component", category: "pedestal", placement: { kind: "point", position: { x: 1000, y: 2000 }, rotationDeg: 0 }, size: { widthMm: 460, depthMm: 460 } });
    const f = allAnchorFindings(m.head.elements["ab1"]!, m.head.elements as Record<string, BimElement>);
    expect(f.map((x) => x.code)).toEqual(["plate-exceeds-support"]);
    // 0.5 * (400 + 300) / sqrt 2 = 247.49 from the centre; 230 allowed: 17.49 over.
    expect(f[0]!.message).toMatch(/17\.\d+ mm|17\.[0-9]+/);
  });
});

describe("storage", () => {
  it("round-trips through JSON and canonical form without change", () => {
    const m = model({ rotationDeg: 30 });
    const el = m.head.elements["ab1"]!;
    const back = JSON.parse(canonicalJson(m.head)) as ModelState;
    expect(back.elements["ab1"]).toEqual(JSON.parse(JSON.stringify(el)));
    const a = readAnchorAssembly(back.elements["ab1"]!)!;
    expect(a.rods).toEqual(readAnchorAssembly(el)!.rods);
    expect(a.pattern).toEqual({ kind: "rectangular", nx: 2, ny: 2, spacingXMm: 250, spacingYMm: 150 });
    expect(a.rotationDeg).toBe(30);
    expect(parseRods(encodeRods(a.rods!))).toEqual(a.rods);
    expect(parsePattern(encodePattern({ kind: "custom" }))).toEqual({ kind: "custom" });
    expect(parseRods("not json")).toBeNull();
    expect(parseRods("[[1,2],[3]]")).toBeNull();
  });

  it("undoes and redoes an edit to an assembly", () => {
    const m = model();
    const edit = m.ok({ type: "set_element_values", elementIds: ["ab1"], values: { [ANCHOR_KEYS.rodLength]: 700 } });
    expect(readAnchorAssembly(m.head.elements["ab1"]!)!.rodLengthMm).toBe(700);
    const undo = m.ok({ type: "undo", revision: edit.revision });
    expect(readAnchorAssembly(m.head.elements["ab1"]!)!.rodLengthMm).toBe(450);
    m.ok({ type: "undo", revision: undo.revision });
    expect(readAnchorAssembly(m.head.elements["ab1"]!)!.rodLengthMm).toBe(700);
  });

  it("undoes and redoes the creation itself, bringing back the same id and rods", () => {
    const m = model();
    const created = canonicalJson(m.head.elements["ab1"]);
    const create = m.log[m.log.length - 1]!;
    const undo = m.ok({ type: "undo", revision: create.revision });
    expect(m.head.elements["ab1"]).toBeUndefined();
    m.ok({ type: "undo", revision: undo.revision });
    expect(canonicalJson(m.head.elements["ab1"])).toBe(created);
    expect(readAnchorAssembly(m.head.elements["ab1"]!)!.rods).toHaveLength(4);
  });

  it("is claimed by no import rule, so an IFC base plate never becomes one", () => {
    const cls = STRUCT_CLASSES_FOR_TEST.find((c) => c.id === "struct.anchor_assembly")!;
    expect(cls.ifc).toMatchObject({ entity: "IfcPlate", predefinedType: "BASE_PLATE", exportOnly: true });
    expect(cls.ifc?.import).toBeUndefined();
    expect(cls.recognize).toBeUndefined();
  });
});

import { STRUCT_CLASSES as STRUCT_CLASSES_FOR_TEST } from "../src";
