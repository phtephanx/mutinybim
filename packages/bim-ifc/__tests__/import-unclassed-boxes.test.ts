/**
 * @jest-environment node
 *
 * An unclassified product can become a generic model when its complete solid matches the stored box,
 * IFC export can preserve its occurrence and type classifications, and the destination supports General.
 * Unsupported products and layers already drawn by an ancestor stay linked. A dedicated class keeps
 * precedence, including when its own rule refuses the product.
 */
import type { BimElement, PartInstance, PartTypeElement } from "@permitzip/bim-kernel";
import { importIfc } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "box", sourceId: "v1", label: "Other tool", disciplines: ["architecture"] };

const ofKind = <K extends BimElement["kind"]>(els: readonly BimElement[], kind: K) => els.filter((e): e is Extract<BimElement, { kind: K }> => e.kind === kind);

/** One product of `entity` on Level 1, a 200 x 100 x 3000 mm box at (1000, 2000, 0), with `rest` after its Tag. */
function one(entity: string, rest: string, name = "Thing", tag = "T-1") {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  const shape = t.body([t.extrude(t.rect(200, 100), 3000)]);
  t.product("Level 1", entity, name, [1000, 2000, 0], shape, rest, { tag });
  return importIfc(t.text(), opts);
}

function onlyBox(plan: ReturnType<typeof importIfc>): { part: PartInstance; type: PartTypeElement } {
  const parts = ofKind(plan.records, "part");
  const types = ofKind(plan.records, "part_type");
  expect(parts).toHaveLength(1);
  expect(types).toHaveLength(1);
  return { part: parts[0] as PartInstance, type: types[0] as PartTypeElement };
}

describe("importIfc: a rectangular solid no class takes comes in as a box of its size", () => {
  it.each([
    ["a curtain-wall mullion", "IFCMEMBER", ".MULLION.", "IfcMember", "MULLION"],
    ["a stair stringer", "IFCMEMBER", ".STRINGER.", "IfcMember", "STRINGER"],
    ["a member with no predefined type", "IFCMEMBER", "$", "IfcMember", undefined],
    ["a curtain-wall panel", "IFCPLATE", ".CURTAIN_PANEL.", "IfcPlate", "CURTAIN_PANEL"],
    ["a covering with no predefined type", "IFCCOVERING", "$", "IfcCovering", undefined],
    ["an insulation covering", "IFCCOVERING", ".INSULATION.", "IfcCovering", "INSULATION"],
    ["a flooring covering", "IFCCOVERING", ".FLOORING.", "IfcCovering", "FLOORING"],
    ["a building element part", "IFCBUILDINGELEMENTPART", ".NOTDEFINED.", "IfcBuildingElementPart", undefined],
    ["a stair flight", "IFCSTAIRFLIGHT", "$,$,$,$,.STRAIGHT.", "IfcStairFlight", "STRAIGHT"],
    ["a ramp flight", "IFCRAMPFLIGHT", ".STRAIGHT.", "IfcRampFlight", "STRAIGHT"],
  ])("%s", (_what, step, rest, entity, predefinedType) => {
    const plan = one(step, rest);
    const { part, type } = onlyBox(plan);
    expect(type.definition).toMatchObject({ category: "generic", typeName: "Thing", geometry: [{ kind: "box", size: [200, 100, 3000] }] });
    expect(type.definition.source).toMatchObject({ kind: "ifc", entity, ...(predefinedType ? { predefinedType } : {}), typeName: "Thing", boundingBoxGeometry: true });
    expect(part).toMatchObject({ mark: "T-1", levelId: "L1", offsetMm: 0, provenance: { ifcGlobalId: expect.any(String) } });
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")).toMatchObject({ converted: 1, linked: [] });
    expect(plan.report.notes[0]).toBe(`1 solid came in as a generic model. IFC export keeps the original classes (1 ${entity}${predefinedType ? ` ${predefinedType}` : ""})`);
  });

  it("retains each occurrence's predefined type when the file type leaves it unset", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const body = t.body([t.extrude(t.rect(50, 150), 3000)]);
    const a = t.product("Level 1", "IFCMEMBER", "First", [0, 0, 0], body, ".MULLION.");
    const b = t.product("Level 1", "IFCMEMBER", "Second", [1500, 0, 0], body, ".STRINGER.");
    t.type("IFCMEMBERTYPE", "Shared size", [a, b]);
    const plan = importIfc(t.text(), opts);
    const types = ofKind(plan.records, "part_type");
    const sources = ofKind(plan.records, "part").map((p) => types.find((v) => v.id === p.typeId)?.definition.source);
    expect(sources).toMatchObject([{ entity: "IfcMember", predefinedType: "MULLION" }, { entity: "IfcMember", predefinedType: "STRINGER" }]);
  });

  it("names it by its type, and products of one type share one box type", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const shape = t.body([t.extrude(t.rect(50, 150), 3000)]);
    const a = t.product("Level 1", "IFCMEMBER", "Mullion 1", [0, 0, 0], shape, ".MULLION.");
    const b = t.product("Level 1", "IFCMEMBER", "Mullion 2", [1500, 0, 0], shape, ".MULLION.");
    t.type("IFCMEMBERTYPE", "Rectangular Mullion : 50 x 150mm", [a, b], "MULLION");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toHaveLength(2);
    const types = ofKind(plan.records, "part_type");
    expect(types.map((x) => x.definition.typeName)).toEqual(["Rectangular Mullion : 50 x 150mm"]);
  });
});

describe("importIfc: the report says what came in as boxes", () => {
  it("first and in one note, however many kinds and other warnings there are", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const box = () => t.body([t.extrude(t.rect(200, 100), 3000)]);
    // Seven proxies drawn off their insertion points, each with a note of its own.
    for (let i = 0; i < 7; i++) t.product("Level 1", "IFCBUILDINGELEMENTPROXY", `Post ${i}`, [i * 1000, 5000, 0], t.body([t.extrude(t.rect(200, 100, [900, 0]), 3000)]), "$");
    for (let i = 0; i < 3; i++) t.product("Level 1", "IFCPLATE", `Panel ${i}`, [i * 1000, 0, 0], box(), ".CURTAIN_PANEL.");
    t.product("Level 1", "IFCMEMBER", "Mullion", [9000, 0, 0], box(), ".MULLION.");
    const { notes } = importIfc(t.text(), opts).report;
    expect(notes.length).toBeGreaterThan(5);
    expect(notes[0]).toBe("4 solids came in as generic models. IFC export keeps the original classes (3 IfcPlate CURTAIN_PANEL and 1 IfcMember MULLION)");
    expect(notes.filter((n) => n.includes("IFC export keeps"))).toHaveLength(1);
  });
});

describe("importIfc: boxes of one size share a part type", () => {
  it("keeps different thicknesses distinct even on one file type", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const panel = (x: number, depth: number) => t.product("Level 1", "IFCPLATE", "Panel", [x, 0, 0], t.body([t.extrude(t.rect(200, 100), depth)]), ".SHEET.");
    t.type("IFCPLATETYPE", "Shared", [panel(0, 10), panel(500, 10.01), panel(1000, 10.01)], "SHEET");
    const { records } = importIfc(t.text(), opts);
    const types = ofKind(records, "part_type");
    expect(types).toHaveLength(2);
    expect(types[1]?.definition.geometry).toEqual([{ kind: "box", center: [0, 0, 5.005], size: [200, 100, 10.01] }]);
    expect(ofKind(records, "part").map((p) => p.typeId)).toEqual([types[0]?.id, types[1]?.id, types[1]?.id]);
  });

  it("wherever the file put their insertion points, and each stands where it did", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    // The same 1200 x 600 x 20 mm board twice: once drawn round its insertion point, once 500 mm off it.
    t.product("Level 1", "IFCCOVERING", "Floor tiles", [0, 0, 0], t.body([t.extrude(t.rect(1200, 600), 20)]), "$");
    t.product("Level 1", "IFCCOVERING", "Floor tiles", [2000, 0, 0], t.body([t.extrude(t.rect(1200, 600, [500, 0]), 20)]), "$");
    // And one 0.3 mm larger, which needs a distinct type.
    t.product("Level 1", "IFCCOVERING", "Floor tiles", [5000, 0, 0], t.body([t.extrude(t.rect(1200.3, 600), 20)]), "$");
    const plan = importIfc(t.text(), opts);
    const types = ofKind(plan.records, "part_type");
    expect(types).toHaveLength(2);
    expect(types[1]?.definition.geometry).toEqual([{ kind: "box", center: [0, 0, 10], size: [1200.3, 600, 20] }]);
    expect(types[0]?.definition.geometry).toEqual([{ kind: "box", center: [0, 0, 10], size: [1200, 600, 20] }]);
    expect(ofKind(plan.records, "part").map((q) => q.position)).toEqual([{ x: 0, y: 0 }, { x: 2500, y: 0 }, { x: 5000, y: 0 }]);
  });
});

describe("importIfc: a box keeps the file's turn", () => {
  it("preserves a non-axis turn and sub-millimetre centre", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const shape = t.body([t.extrude(t.rect(200, 100, [100, 0]), 10.01)]);
    t.product("Level 1", "IFCPLATE", "Panel", [0.02, 0.03, 20.04], shape, ".SHEET.", { axis: [0.6, 0.8, 0] });
    const { part } = onlyBox(importIfc(t.text(), opts));
    expect(part.rotationDeg).toBeCloseTo(53.130102354, 8);
    expect(part.position.x).toBeCloseTo(60.02, 8);
    expect(part.position.y).toBeCloseTo(80.03, 8);
    expect(part.offsetMm).toBeCloseTo(20.04, 8);
  });

  it("keeps a tilted placement linked even when its local solid is rectangular", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const body = t.body([t.extrude(t.rect(200, 100), 3000)]);
    const placement = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([0, 0, 0], [0.0001, 0, 1], [0, 1, 0]));
    t.add("IFCPLATE", `${t.guid()},$,'Panel',$,$,#${placement},#${body},$,.SHEET.`);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.stayLinked).toBe(1);
  });

  it("even when the file's insertion point is away from its shape, with no note for it", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    // A panel drawn 3 m off its insertion point, turned 90 degrees.
    t.product("Level 1", "IFCPLATE", "Panel", [1000, 1000, 0], t.body([t.extrude(t.rect(1500, 20, [3000, 0]), 2400)]), ".CURTAIN_PANEL.", { axis: [0, 1, 0] });
    const plan = importIfc(t.text(), opts);
    const [part] = ofKind(plan.records, "part");
    expect(part?.rotationDeg).toBe(90);
    expect(part?.position.x).toBeCloseTo(1000, 1);
    expect(part?.position.y).toBeCloseTo(4000, 1);
    expect(ofKind(plan.records, "part_type")[0]?.definition.geometry).toEqual([{ kind: "box", center: [0, 0, 1200], size: [1500, 20, 2400] }]);
    expect(plan.report.notes.filter((n) => n.includes("insertion point"))).toEqual([]);
  });
});

describe("importIfc: the box is the last resort", () => {
  it("a ceiling is still a ceiling, and furniture still furniture", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    t.product("Level 1", "IFCCOVERING", "Ceiling", [0, 0, 0], t.body([t.extrude(t.polygon([[0, 0], [4000, 0], [4000, 3000], [0, 3000]]), 10, t.axis3([0, 0, 2700]))]), ".CEILING.");
    t.product("Level 1", "IFCFURNISHINGELEMENT", "Table", [4000, 2000, 0], t.body([t.extrude(t.rect(1800, 900), 750)]));
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "ceiling")).toHaveLength(1);
    expect(ofKind(plan.records, "component")).toHaveLength(1);
    expect(ofKind(plan.records, "part")).toEqual([]);
  });

  it("a wall its own rule refuses stays linked with that reason, not a box", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    // Leaning: pushed up and sideways, so it isn't an upright wall.
    t.product("Level 1", "IFCWALL", "Leaning wall", [0, 0, 0], t.body([t.extrude(t.rect(4000, 200), 3000, null, [0.4, 0, 1])]), ".STANDARD.");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "wall")).toEqual([]);
    expect(ofKind(plan.records, "part")).toEqual([]);
    const walls = plan.report.classes.find((c) => c.classId === "arch.wall");
    expect(walls?.converted).toBe(0);
    expect(walls?.linked).toHaveLength(1);
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")).toBeUndefined();
  });

  it("a sloped ceiling stays linked as a ceiling with its reason, not a box", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    t.product("Level 1", "IFCCOVERING", "Sloped ceiling", [0, 0, 0], t.body([t.extrude(t.polygon([[0, 0], [4000, 0], [4000, 3000], [0, 3000]]), 10, t.axis3([0, 0, 2700], [0.3, 0, 1]))]), ".CEILING.");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "ceiling")).toEqual([]);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.classes.find((c) => c.classId === "arch.ceiling")?.linked).toHaveLength(1);
  });

  // A handrail, where only guardrails are a class, now comes in as its exact box: `import-railings.test.ts`.
  it.each([
    ["a gable roof, where only flat roofs are a class", "IFCROOF", ".GABLE_ROOF."],
    ["a half-turn stair, where only straight stairs are a class", "IFCSTAIR", ".HALF_TURN_STAIR."],
  ])("%s stays linked, not a box", (_what, step, rest) => {
    const plan = one(step, rest);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")).toBeUndefined();
    expect(plan.report.stayLinked).toBe(1);
  });

  it("a space no class takes, and a whole made of other elements, don't come in as boxes", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const box = () => t.body([t.extrude(t.rect(1000, 1000), 1000)]);
    t.product("Level 1", "IFCSPACE", "Porch", [0, 0, 0], box(), ".ELEMENT.,.EXTERNAL.,$");
    const whole = t.product("Level 1", "IFCRAMP", "Ramp", [3000, 0, 0], null, ".STRAIGHT_RUN_RAMP.");
    const flight = t.product("Level 1", "IFCRAMPFLIGHT", "Ramp flight", [3000, 0, 0], box(), ".STRAIGHT.");
    t.add("IFCRELAGGREGATES", `${t.guid()},$,$,$,#${whole},(#${flight})`);
    const plan = importIfc(t.text(), opts);
    const parts = ofKind(plan.records, "part");
    const types = ofKind(plan.records, "part_type");
    expect(parts).toHaveLength(1);
    expect(types.map((x) => x.definition.source)).toEqual([expect.objectContaining({ entity: "IfcRampFlight" })]);
  });

  it("does not substitute boxes for an incomplete roof aggregate or its refused slabs", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const roof = t.product("Level 1", "IFCROOF", "Roof", [0, 0, 0], null, ".GABLE_ROOF.");
    const slope = t.body([t.extrude(t.rect(4000, 2000), 100, t.axis3([0, 0, 0], [0, 1, 4]))]);
    const left = t.product("Level 1", "IFCSLAB", "Sloping slab", [0, 0, 3000], slope, ".ROOF.");
    const right = t.product("Level 1", "IFCSLAB", "Missing shape", [0, 2000, 3000], null, ".ROOF.");
    t.add("IFCRELAGGREGATES", `${t.guid()},$,$,$,#${roof},(#${left},#${right})`);
    const plan = importIfc(t.text(), opts);
    expect(plan.report.converted).toBe(0);
    expect(plan.report.stayLinked).toBeGreaterThanOrEqual(2);
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")).toBeUndefined();
  });

  it.each(["FLOORING", "INSULATION"])("keeps distinct occurrence kinds on one file type, starting with %s", (first) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const shape = t.body([t.extrude(t.rect(1200, 600), 20)]);
    const kinds = [first, first === "FLOORING" ? "INSULATION" : "FLOORING", first];
    const items = kinds.map((kind, i) => t.product("Level 1", "IFCCOVERING", "Layer", [i * 1500, 0, 0], shape, `.${kind}.`, { tag: kind }));
    t.type("IFCCOVERINGTYPE", "Shared", items);
    const { records } = importIfc(t.text(), opts);
    const types = ofKind(records, "part_type");
    expect(types).toHaveLength(2);
    expect(ofKind(records, "part")).toHaveLength(3);
    for (const part of ofKind(records, "part")) {
      expect(types.find((type) => type.id === part.typeId)?.definition.source).toMatchObject({ entity: "IfcCovering", predefinedType: part.mark });
    }
  });

  it.each([
    { mapped: true, axisOnly: false },
    { mapped: false, axisOnly: false },
    { mapped: true, axisOnly: true },
    { mapped: false, axisOnly: true },
  ])("checks the parent type before boxing a layer (mapped=$mapped, axisOnly=$axisOnly)", ({ mapped, axisOnly }) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    // A reference to an Axis is not an occurrence solid. The Body still comes from the type.
    const axis = axisOnly ? t.body([t.add("IFCPOLYLINE", `(#${t.pt(-2000, 0)},#${t.pt(2000, 0)})`)], "Axis", "Curve2D") : null;
    const wall = t.product("Level 1", "IFCWALL", "Wall", [0, 0, 0], axis, ".STANDARD.");
    const rep = t.add("IFCSHAPEREPRESENTATION", `$,'Body','SweptSolid',(#${t.extrude(t.rect(4000, 300), 3000)})`);
    const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${rep}`);
    const type = t.add("IFCWALLTYPE", `${t.guid()},$,'Wall type',$,$,$,${mapped ? `(#${map})` : "$"},$,$,.STANDARD.`);
    t.add("IFCRELDEFINESBYTYPE", `${t.guid()},$,$,$,(#${wall}),#${type}`);
    const brick = t.product("Level 1", "IFCBUILDINGELEMENTPART", "Brick", [0, -100, 0], t.body([t.extrude(t.rect(4000, 100), 3000)]), ".NOTDEFINED.");
    t.add("IFCRELAGGREGATES", `${t.guid()},$,$,$,#${wall},(#${brick})`);
    const { records } = importIfc(t.text(), opts);
    expect(ofKind(records, "wall")).toHaveLength(mapped ? 1 : 0);
    expect(ofKind(records, "part")).toHaveLength(mapped ? 0 : 1);
  });

  it.each([
    ["Reference", "solid", false, 1, 0],
    ["Reference", "solid", true, 1, 0],
    ["Reference", "missing", true, 1, 0],
    ["Clearance", "curve", true, 0, 0],
    ["Clearance", "curve", false, 0, 1],
  ] as const)("checks the actual whole when a layer precedes it (%s, %s, mapped=%s)", (label, item, mapped, walls, layers) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const brick = t.product("Level 1", "IFCBUILDINGELEMENTPART", "Brick", [0, -100, 0], t.body([t.extrude(t.rect(4000, 100), 3000)]), ".NOTDEFINED.");
    const solid = t.extrude(t.rect(4000, 300), 3000);
    const ref = item === "solid" ? solid : item === "missing" ? 99999 : t.add("IFCPOLYLINE", `(#${t.pt(-2000, 0)},#${t.pt(2000, 0)})`);
    const shape = t.body([ref], label, item === "curve" ? "Curve2D" : "SweptSolid");
    const wall = t.product("Level 1", "IFCWALL", "Wall", [0, 0, 0], shape, ".STANDARD.");
    if (mapped) {
      const rep = t.add("IFCSHAPEREPRESENTATION", `$,'Body','SweptSolid',(#${solid})`);
      const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${rep}`);
      const type = t.add("IFCWALLTYPE", `${t.guid()},$,'Wall type',$,$,$,(#${map}),$,$,.STANDARD.`);
      t.add("IFCRELDEFINESBYTYPE", `${t.guid()},$,$,$,(#${wall}),#${type}`);
    }
    t.add("IFCRELAGGREGATES", `${t.guid()},$,$,$,#${wall},(#${brick})`);
    const { records } = importIfc(t.text(), opts);
    expect(ofKind(records, "wall")).toHaveLength(walls);
    expect(ofKind(records, "part")).toHaveLength(layers);
    expect(ofKind(records, "part_type")).toHaveLength(layers);
  });

  it.each([
    ["Reference", "Tessellation", true], ["Reference", "Tessellation", false],
    ["Clearance", "Tessellation", true], ["Clearance", "Tessellation", false],
    ["Box", "BoundingBox", true], ["Box", "BoundingBox", false],
    ["Reference", "BoundingBox", true], ["Reference", "BoundingBox", false],
    ["Axis", "Curve2D", true], ["Axis", "Curve2D", false],
  ] as const)("never brings in a proxy and its layer both (%s, %s, child first=%s)", (label, kind, childFirst) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const item = kind === "Tessellation" ? faceSet(t, true, ".T.")
      : kind === "BoundingBox" ? t.add("IFCBOUNDINGBOX", `#${t.pt(0, 0, 0)},200.,100.,3000.`)
        : t.add("IFCPOLYLINE", `(#${t.pt(0, 0)},#${t.pt(200, 0)})`);
    const layer = () => t.product("Level 1", "IFCBUILDINGELEMENTPART", "Layer", [100, 25, 0], t.body([t.extrude(t.rect(200, 50), 3000)]), ".NOTDEFINED.", { tag: "Layer" });
    const first = childFirst ? layer() : null;
    const proxy = t.product("Level 1", "IFCBUILDINGELEMENTPROXY", "Parent", [0, 0, 0], t.body([item], label, kind), "$", { tag: "Parent" });
    const child = first ?? layer();
    t.add("IFCRELAGGREGATES", `${t.guid()},$,$,$,#${proxy},(#${child})`);
    const plan = importIfc(t.text(), opts);
    if (kind !== "Curve2D") {
      // The proxy has no body, only a box or a mesh in another representation: it stays linked rather than coming in
      // as that box, and the linked model, which draws it so, still draws its layer with it. Nothing is drawn twice.
      expect(ofKind(plan.records, "part")).toEqual([]);
      expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([{ reason: expect.stringMatching(/^its shape is (a mesh|a box only), and a generic model here can only be a box, upright prism or cylinder$/), count: 1 }]);
      return;
    }
    expect(onlyBox(plan).part.mark).toBe("Layer");
  });

  it("a part its whole already draws isn't drawn again as a box", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.product("Level 1", "IFCWALL", "Wall", [0, 0, 0], t.body([t.extrude(t.rect(4000, 300), 3000)]), ".STANDARD.");
    const brick = t.product("Level 1", "IFCBUILDINGELEMENTPART", "Brick", [0, -100, 0], t.body([t.extrude(t.rect(4000, 100), 3000)]), ".NOTDEFINED.");
    t.add("IFCRELAGGREGATES", `${t.guid()},$,$,$,#${wall},(#${brick})`);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "wall")).toHaveLength(1);
    expect(ofKind(plan.records, "part")).toEqual([]);
  });

  it.each([
    ["a reinforcing bar", "IFCREINFORCINGBAR", "$,12.,113.,6000.,.MAIN.,.PLAIN."],
    ["a bolt", "IFCMECHANICALFASTENER", "20.,60.,.BOLT."],
    ["ground put back", "IFCEARTHWORKSFILL", ".EMBANKMENT."],
    ["a layer of the ground", "IFCGEOTECHNICALSTRATUM", ".SOLID."],
  ])("%s is never a box", (_what, step, rest) => {
    expect(ofKind(one(step, rest).records, "part")).toEqual([]);
  });
});

/** One member with this body. */
const shaped = (make: (t: IfcText) => readonly number[], kind?: string) => {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  t.product("Level 1", "IFCMEMBER", "Thing", [0, 0, 0], t.body(make(t), "Body", kind), "$");
  return importIfc(t.text(), opts);
};
/** The faces of a 200 x 100 x 3000 mm block; `without` leaves the last ones off, `turned` turns the first one round. */
const block = (t: IfcText, shell: string, { without = 0, turned = false } = {}) => {
  const at = [[0, 0, 0], [200, 0, 0], [200, 100, 0], [0, 100, 0], [0, 0, 3000], [200, 0, 3000], [200, 100, 3000], [0, 100, 3000]].map(([x, y, z]) => t.pt(x as number, y as number, z as number));
  const sides = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const faces = sides.slice(0, sides.length - without).map((side, i) => {
    const loop = t.add("IFCPOLYLOOP", `(${(turned && i === 0 ? [...side].reverse() : side).map((c) => `#${at[c]}`).join(",")})`);
    return t.add("IFCFACE", `(#${t.add("IFCFACEOUTERBOUND", `#${loop},${turned && i === 0 ? ".F." : ".T."}`)})`);
  });
  return t.add(shell, `(${faces.map((f) => `#${f}`).join(",")})`);
};

/** The same closed block in either tessellated encoding. */
function faceSet(t: IfcText, triangles: boolean, closed: string, duplicate = false): number {
  const coords = t.add("IFCCARTESIANPOINTLIST3D", "((0.,0.,0.),(200.,0.,0.),(200.,100.,0.),(0.,100.,0.),(0.,0.,3000.),(200.,0.,3000.),(200.,100.,3000.),(0.,100.,3000.))");
  const sides = "(1,3,2),(1,4,3),(5,6,7),(5,7,8),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,4,8),(3,8,7),(4,1,5),(4,5,8)";
  if (triangles) return t.add("IFCTRIANGULATEDFACESET", `#${coords},$,${closed},(${sides}${duplicate ? "," + sides : ""}),$`);
  const faces = ["(1,4,3,2)", "(5,6,7,8)", "(1,2,6,5)", "(2,3,7,6)", "(3,4,8,7)", "(4,1,5,8)"];
  const ids = faces.map((face) => `#${t.add("IFCINDEXEDPOLYGONALFACE", face)}`);
  return t.add("IFCPOLYGONALFACESET", `#${coords},${closed},(${ids.join(",")}),$`);
}

describe("importIfc: the entire solid must match the saved box", () => {
  const UNSURE = "the importer could not verify a matching box, upright prism or cylinder";

  it.each(["15.,$,$", "15.,$,15.", "14.,$,$", "14.,20.,$", "60.,$,$"])("leaves hollow rectangles linked (%s)", (section) => {
    const plan = shaped((t) => [t.extrude(t.add("IFCRECTANGLEHOLLOWPROFILEDEF", `.AREA.,$,$,100.,100.,${section}`), 3000)]);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([{ reason: UNSURE, count: 1 }]);
  });

  it.each([25, 10, 50, 60, 0])("leaves a circular hollow section with a %d mm wall linked", (wall) => {
    const plan = shaped((t) => [t.extrude(t.add("IFCCIRCLEHOLLOWPROFILEDEF", `.AREA.,$,$,50.,${wall}.`), 3000)]);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([{ reason: UNSURE, count: 1 }]);
  });

  it("rejects near-full solids without poisoning a valid sibling of the same type", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const panel = (profile: number, x: number) => t.product("Level 1", "IFCPLATE", "Panel", [x, 0, 0], t.body([t.extrude(profile, 100)]), ".SHEET.");
    const a = panel(t.polygon([[0, 0], [200, 0], [200, 99], [199, 100], [0, 100]]), 0);
    const b = panel(t.rect(200, 100), 1000);
    const c = panel(t.add("IFCROUNDEDRECTANGLEPROFILEDEF", ".AREA.,$,$,200.,100.,1."), 2000);
    t.type("IFCPLATETYPE", "Panel", [a, b, c], "SHEET");
    const plan = importIfc(t.text(), opts);
    // The panel with one corner cut off is exactly that five-sided prism, so it comes in as itself; it and the box each
    // get a part type of their own shape; the rounded one, read only by its corners, stays linked.
    const parts = ofKind(plan.records, "part");
    const types = ofKind(plan.records, "part_type");
    const kindAt = (x: number) => types.find((ty) => ty.id === parts.find((p) => p.position.x === x)?.typeId)?.definition.geometry.map((g) => g.kind);
    expect(parts.map((p) => p.position)).toEqual([{ x: 100, y: 50 }, { x: 1000, y: 0 }]);
    expect([kindAt(100), kindAt(1000)]).toEqual([["extrusion"], ["box"]]);
    expect(plan.report.classes.find((line) => line.classId === "gen.generic_model")?.linked).toEqual([{ reason: UNSURE, count: 1 }]);
  });

  it("does not use gross volume when a separate opening cuts a plate", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const body = t.body([t.extrude(t.rect(1000, 1000), 100)]);
    const cut = t.product("Level 1", "IFCPLATE", "Cut", [0, 0, 0], body, ".SHEET.");
    t.product("Level 1", "IFCPLATE", "Control", [2000, 0, 0], body, ".SHEET.");
    // A centred 900 x 900 mm through-opening leaves just 19% of the gross plate.
    const hole = t.body([t.extrude(t.rect(900, 900), 100)]);
    const placement = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([0, 0, 0]));
    const opening = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Void',$,$,#${placement},#${hole},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${cut},#${opening}`);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part").map((p) => p.position.x)).toEqual([2000]);
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([{ reason: UNSURE, count: 1 }]);
  });

  it.each<[string, (t: IfcText) => readonly number[]]>([
    ["a plate with a small internal void", (t) => {
      const loop = (d: number) => t.add("IFCPOLYLINE", `(#${t.pt(-d, -d)},#${t.pt(d, -d)},#${t.pt(d, d)},#${t.pt(-d, d)},#${t.pt(-d, -d)})`);
      return [t.extrude(t.add("IFCARBITRARYPROFILEDEFWITHVOIDS", `.AREA.,$,#${loop(100)},(#${loop(1)})`), 100)];
    }],
    ["an open indexed rectangle", (t) => {
      const coords = t.add("IFCCARTESIANPOINTLIST2D", "((0.,0.),(200.,0.),(200.,100.),(0.,100.))");
      const curve = t.add("IFCINDEXEDPOLYCURVE", `#${coords},(IFCLINEINDEX((1,2,3,4))),.F.`);
      return [t.extrude(t.add("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,$,#${curve}`), 3000)];
    }],
    ["a rounded outline with its bounding corners", (t) => [t.extrude(t.add("IFCROUNDEDRECTANGLEPROFILEDEF", ".AREA.,$,$,200.,100.,3."), 100)]],
    ["two overlapping solids", (t) => [t.extrude(t.rect(200, 100), 100), t.extrude(t.rect(200, 100, [1, 1]), 100)]],
    ["coincident solids under distinct ids", (t) => [t.extrude(t.rect(200, 100), 100), t.extrude(t.rect(200, 100), 100)]],
    ["a duplicated mapped rectangle", (t) => {
      const item = t.extrude(t.rect(100, 50), 1500);
      const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${t.add("IFCSHAPEREPRESENTATION", `$,'Body','SweptSolid',(#${item},#${item})`)}`);
      return [t.add("IFCMAPPEDITEM", `#${map},#${t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3D", `$,$,#${t.pt(0, 0, 0)},2.,$`)}`)];
    }],
    ["a triangulated set marked open", (t) => [faceSet(t, true, ".F.")]],
    ["a polygonal set marked open", (t) => [faceSet(t, false, ".F.")]],
    ["an invalid Closed flag", (t) => [faceSet(t, true, ".UNKNOWN.")]],
    ["a mesh whose faces are repeated", (t) => [faceSet(t, true, ".T.", true)]],
    ["a shell marked open", (t) => [t.add("IFCSHELLBASEDSURFACEMODEL", `(#${block(t, "IFCOPENSHELL")})`)]],
    ["an unclosed profile", (t) => {
      const curve = t.add("IFCPOLYLINE", `(#${t.pt(0, 0)},#${t.pt(200, 0)},#${t.pt(200, 100)},#${t.pt(0, 100)})`);
      return [t.extrude(t.add("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,$,#${curve}`), 3000)];
    }],
    // Material area is 203π mm², just under half of 36 x 36, even if the polygon samples miss the extrema.
    ["a tube just below half fill", (t) => [t.extrude(t.add("IFCCIRCLEHOLLOWPROFILEDEF", ".AREA.,$,$,18.,7."), 3000)]],
    ["the same tube with rotated profile axes", (t) => {
      const at = t.axis2([0, 0], [Math.cos(Math.PI / 16), Math.sin(Math.PI / 16)]);
      return [t.extrude(t.add("IFCCIRCLEHOLLOWPROFILEDEF", `.AREA.,$,#${at},18.,7.`), 3000)];
    }],
    ["one of two posts repeated to reach half the box", (t) => {
      const first = t.extrude(t.rect(100, 100), 3000);
      return [first, first, t.extrude(t.rect(100, 100, [500, 0]), 3000)];
    }],
    ["a hollow tube", (t) => [t.extrude(t.add("IFCCIRCLEHOLLOWPROFILEDEF", ".AREA.,$,$,50.,3."), 3000)]],
    ["two posts far apart", (t) => [t.extrude(t.rect(100, 100), 3000), t.extrude(t.rect(100, 100, [5000, 0]), 3000)]],
    ["a 6 m mullion cut down to 1 m", (t) => {
      const plane = t.add("IFCPLANE", `#${t.axis3([0, 0, 1000])}`);
      return [t.add("IFCBOOLEANCLIPPINGRESULT", `.DIFFERENCE.,#${t.extrude(t.rect(100, 100), 6000)},#${t.add("IFCHALFSPACESOLID", `#${plane},.F.`)}`)];
    }],
    ["a small piece beside one that can't be read", (t) => [t.extrude(t.rect(50, 50), 100), t.add("IFCSWEPTDISKSOLID", `#${t.add("IFCPOLYLINE", `(#${t.pt(0, 0, 0)},#${t.pt(0, 0, 3000)})`)},25.,$,$,$`)]],
    ["a mesh with a face missing", (t) => [t.add("IFCFACETEDBREP", `#${block(t, "IFCCLOSEDSHELL", { without: 1 })}`)]],
  ])("%s stays linked", (_what, make) => {
    const plan = shaped(make);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([{ reason: UNSURE, count: 1 }]);
  });

  // Not a box, but exactly an upright prism or cylinder: it comes in as that solid, not as the box around it.
  it.each<[string, (t: IfcText) => readonly number[], string]>([
    ["a triangular slab filling exactly half", (t) => [t.extrude(t.polygon([[0, 0], [200, 0], [0, 100]]), 100)], "extrusion"],
    ["a solid circle", (t) => [t.extrude(t.add("IFCCIRCLEPROFILEDEF", ".AREA.,$,$,50."), 100)], "cylinder"],
    ["an L-shaped floor", (t) => [t.extrude(t.polygon([[0, 0], [10000, 0], [10000, 1000], [1000, 1000], [1000, 10000], [0, 10000]]), 20)], "extrusion"],
  ])("%s comes in as itself, not as its box", (_what, make, kind) => {
    const { type } = onlyBox(shaped(make));
    expect(type.definition.geometry.map((g) => g.kind)).toEqual([kind]);
  });

  it("a skew extrusion stays linked as tilted", () => {
    const plan = shaped((t) => [t.extrude(t.rect(200, 100), 100, null, [0.001, 0, 1])]);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([
      { reason: "it is a prism or cylinder tilted, neither plumb nor level, and a generic model here only stands upright or lies level", count: 1 },
    ]);
  });

  // A box out of level can't be a part, which only turns about the vertical: the report says so.
  it.each<[string, (t: IfcText) => readonly number[]]>([
    ["a tiny tilt of the solid", (t) => [t.extrude(t.rect(200, 100), 100, t.axis3([0, 0, 0], [0, 0.001, 1], [1, 0, 0]))]],
    ["a brace leaning 45 degrees", (t) => [t.extrude(t.rect(100, 100), 6000, t.axis3([0, 0, 0], [1, 0, 1], [0, 1, 0]))]],
  ])("%s stays linked as a tilted box", (_what, make) => {
    const plan = shaped(make);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([
      { reason: "it is a box tilted out of level, and a generic model here only turns about the vertical", count: 1 },
    ]);
  });

  it.each<[string, (t: IfcText) => readonly number[]]>([
    ["a rectangular polygon", (t) => [t.extrude(t.polygon([[0, 0], [200, 0], [200, 100], [0, 100]]), 3000)]],
    ["an indexed profile closed by its final segment", (t) => {
      const coords = t.add("IFCCARTESIANPOINTLIST2D", "((0.,0.),(200.,0.),(200.,100.),(0.,100.))");
      const curve = t.add("IFCINDEXEDPOLYCURVE", `#${coords},(IFCLINEINDEX((1,2,3,4,1))),.F.`);
      return [t.extrude(t.add("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,$,#${curve}`), 3000)];
    }],
    ["a closed mesh", (t) => [t.add("IFCFACETEDBREP", `#${block(t, "IFCCLOSEDSHELL")}`)]],
    ["a mesh with a face written backwards and flagged so", (t) => [t.add("IFCFACETEDBREP", `#${block(t, "IFCCLOSEDSHELL", { turned: true })}`)]],
    ["a closed set of faces", (t) => [t.add("IFCFACEBASEDSURFACEMODEL", `(#${block(t, "IFCCONNECTEDFACESET")})`)]],
    ["a triangulated mesh", (t) => [faceSet(t, true, ".T.")]],
    ["a triangulated mesh without a Closed flag", (t) => [faceSet(t, true, "$")]],
    ["a polygonal mesh without a Closed flag", (t) => [faceSet(t, false, "$")]],
    ["a mapped shape at twice its size", (t) => {
      const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${t.add("IFCSHAPEREPRESENTATION", `$,'Body','SweptSolid',(#${t.extrude(t.rect(100, 50), 1500)})`)}`);
      return [t.add("IFCMAPPEDITEM", `#${map},#${t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3D", `$,$,#${t.pt(0, 0, 0)},2.,$`)}`)];
    }],
  ])("%s comes in as its box", (_what, make) => {
    expect(onlyBox(shaped(make)).type.definition.geometry).toEqual([{ kind: "box", center: [0, 0, 1500], size: [200, 100, 3000] }]);
  });
});
