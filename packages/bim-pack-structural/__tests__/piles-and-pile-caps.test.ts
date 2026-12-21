/**
 * @jest-environment node
 *
 * Piles and pile caps (idea bank #78). A pile cap (`struct.pile_cap`) is a
 * footing of its own class, IfcFooting PILE_CAP, with the pad footing's
 * thickness and block body. A pile (`struct.pile`, any component in the
 * "pile" category) is IfcPile, with a length (`struct.pile_length_mm`) and a
 * round body that runs down from its top by that length when specified. 3D views and sections draw both from the class bodies here.
 *
 * Fails on main: neither class, the length parameter nor either body existed.
 */
import { DEFAULT_SETTINGS, measureElement, takeoffTotals, classSolidsOf, executeCommand, planGraphicsContext, planGraphicsOf, withUpgradePolicy, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { activeClassRegistry, buildClassIndex } from "@permitzip/bim-kernel/registry";
import { extractExportScene } from "@permitzip/bim-kernel/formats";
import { activePackSet, runPackLint } from "@permitzip/bim-pack";
import { STRUCT_CLASSES, STRUCT_PARAMETER_SET, STRUCTURAL_BODIES, STRUCTURAL_CLASSES, STRUCTURAL_FIELD_PROVIDER } from "../src";

const FT = 304.8;
const IN = 25.4;

function run(commands: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let model: ModelState = { modelId: "piles", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      for (const command of commands) {
        const res = executeCommand(model, command);
        if (!res.ok) throw new Error(`${command.type} failed: ${res.error.message}`);
        model = { ...res.model, revision: (model.revision + 1) as Revision };
      }
      return model;
    },
  );
}

/** Level 1 at 10 ft; a 7 ft pile cap 3 ft deep, its top 8 in. down; a 40 ft pile, and one with no length or class. */
const model = run([
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 10 * FT },
  { type: "create_element", elementId: "pc-1", levelId: "L1", kind: "component", category: "footing", classId: "struct.pile_cap", placement: { kind: "point", position: { x: 0, y: 0 } }, baseOffsetMm: -8 * IN, size: { widthMm: 7 * FT, depthMm: 7 * FT }, values: { "struct.footing_thickness_mm": 36 * IN } },
  { type: "create_element", elementId: "p-1", levelId: "L1", kind: "component", category: "pile", classId: "struct.pile", placement: { kind: "point", position: { x: 2 * FT, y: -2 * FT } }, baseOffsetMm: -38 * IN, size: { widthMm: 16 * IN, depthMm: 16 * IN }, values: { "struct.pile_length_mm": 40 * FT } },
  { type: "create_element", elementId: "p-2", levelId: "L1", kind: "component", category: "pile", placement: { kind: "point", position: { x: -2 * FT, y: 2 * FT } }, baseOffsetMm: -38 * IN, size: { widthMm: 16 * IN, depthMm: 16 * IN } },
]);

const el = (id: string): BimElement => {
  const e = model.elements[id];
  if (!e) throw new Error(`${id} missing`);
  return e;
};

/** The one prism a record's class body builds, as its plan extent and heights. */
function prismOf(id: string) {
  const parts = classSolidsOf(el(id), { elements: model.elements, floorMm: 10 * FT }, activeClassRegistry());
  expect(parts).toHaveLength(1);
  const shape = parts?.[0]?.shape;
  if (shape?.form !== "prism") throw new Error(`${id}: no prism`);
  const xs = shape.outline.map((p) => p.x);
  const ys = shape.outline.map((p) => p.y);
  return { z0: shape.z0, z1: shape.z1, width: Math.max(...xs) - Math.min(...xs), depth: Math.max(...ys) - Math.min(...ys), outline: shape.outline };
}

describe("piles and pile caps", () => {
  it("declares a pile cap footing, a pile class and a pile length, each with its IFC entity", () => {
    expect(STRUCT_CLASSES.find((c) => c.id === "struct.pile_cap")).toMatchObject({ parent: "struct.footing", ifc: { entity: "IfcFooting", predefinedType: "PILE_CAP" } });
    expect(STRUCTURAL_CLASSES.find((c) => c.id === "struct.pile")).toMatchObject({ ifc: { entity: "IfcPile" }, recognize: { elementKinds: ["component"] } });
    const length = STRUCT_PARAMETER_SET.parameters.find((p) => p.key === "struct.pile_length_mm");
    expect(length).toMatchObject({ classes: ["struct.pile"], kind: "length", unit: "mm", ifc: { pset: "MutinyBIM_Structural", property: "PileLength" } });
    const thickness = STRUCT_PARAMETER_SET.parameters.find((p) => p.key === "struct.footing_thickness_mm");
    // Every footing class states it, the pile cap among them.
    expect(thickness?.classes).toEqual(["struct.footing"]);
    for (const id of ["struct.footing_pad", "struct.pile_cap"]) expect(activeClassRegistry().ancestors(id)).toContain("struct.footing");
    expect(STRUCTURAL_BODIES.map((b) => b.classId)).toEqual(expect.arrayContaining(["struct.pile_cap", "struct.pile"]));
  });

  it("puts a pile cap in the footings, and a component in the pile category in the piles", () => {
    const registry = activeClassRegistry();
    const index = buildClassIndex(registry, model);
    expect(registry.ancestors("struct.pile_cap")).toEqual(expect.arrayContaining(["struct.pile_cap", "struct.footing"]));
    expect(index.classesOf(el("pc-1").id)).toEqual(expect.arrayContaining(["struct.pile_cap", "struct.footing"]));
    expect(index.classesOf(el("p-1").id)).toContain("struct.pile");
    expect(index.classesOf(el("p-2").id)).toContain("struct.pile");
  });

  it("does not infer a pad from the footing category alone", () => {
    const cap = el("pc-1");
    if (cap.kind !== "component") throw new Error("Expected a footing");
    const field = STRUCTURAL_FIELD_PROVIDER.fields?.find((f) => f.path === "footing_kind");
    const ctx = { elements: model.elements };
    expect(field?.read?.(cap, ctx)).toBe("Pile cap");
    expect(field?.read?.({ ...cap, classId: "struct.footing" }, ctx)).toBe("Unspecified");
  });

  it("draws the cap outline and both explicit and category-only shafts on foundation plans", () => {
    const ctx = planGraphicsContext(model, { levelId: "L1", scale: 48, discipline: "structure", detail: "medium", drawing: "view" });
    const cap = planGraphicsOf(el("pc-1"), ctx);
    expect(cap).toContainEqual(expect.objectContaining({ form: "polyline", closed: true, dash: "hidden" }));
    expect(cap).toContainEqual(expect.objectContaining({ form: "tag_place" }));
    for (const [id, x, y] of [["p-1", 609.6, -609.6], ["p-2", -609.6, 609.6]] as const) {
      expect(planGraphicsOf(el(id), ctx)).toMatchObject([{ form: "arc", center: { x, y }, radiusMm: 203.2, sweepDeg: 360 }]);
    }
  });

  it("draws a pile cap as a block from its top down by its thickness", () => {
    const cap = prismOf("pc-1");
    expect(cap.z1).toBeCloseTo(10 * FT - 8 * IN, 6);
    expect(cap.z0).toBeCloseTo(10 * FT - 8 * IN - 36 * IN, 6);
    expect(cap.width).toBeCloseTo(7 * FT, 6);
    expect(cap.depth).toBeCloseTo(7 * FT, 6);
  });

  it("gives a pile cap with no stated thickness no body, thickness or volume: the 18 in. default is the pad's", () => {
    const cap = el("pc-1");
    if (cap.kind !== "component") throw new Error("Expected a footing");
    const bare: BimElement = { ...cap, values: {} };
    const elements = { ...model.elements, "pc-1": bare };
    const thickness = STRUCTURAL_FIELD_PROVIDER.fields?.find((f) => f.path === "thickness" && f.classes.includes("struct.footing"));
    expect(classSolidsOf(bare, { elements, floorMm: 0 }, activeClassRegistry())).toBeNull();
    expect(thickness?.read?.(bare, { elements })).toBeNull();
    expect(measureElement(elements, bare)?.values["qto.volume"]).toBeUndefined();
    expect(measureElement(model.elements, cap)?.values["qto.volume"]).toBeCloseTo(2.1336 ** 2 * 0.9144, 6);
  });

  it("draws a pile as a round shaft of its width, from its top down by its length", () => {
    const pile = prismOf("p-1");
    expect(pile.z1).toBeCloseTo(10 * FT - 38 * IN, 6);
    expect(pile.z0).toBeCloseTo(10 * FT - 38 * IN - 40 * FT, 6);
    // Every corner of the outline is on the circle around its point.
    for (const p of pile.outline) expect(Math.hypot(p.x - 2 * FT, p.y + 2 * FT)).toBeCloseTo(8 * IN, 6);
    expect(pile.outline.length).toBeGreaterThanOrEqual(16);
  });

  it("keeps the plan symbol but withholds unknown shaft geometry, quantities and the schedule length", () => {
    const pile = el("p-2");
    const length = STRUCTURAL_FIELD_PROVIDER.fields?.find((f) => f.path === "pile_length");
    expect(length?.read?.(pile, { elements: model.elements })).toBeNull();
    expect(classSolidsOf(pile, { elements: model.elements, floorMm: 10 * FT }, activeClassRegistry(), "check")).toEqual([]);
    const ids = extractExportScene(model, { kind: "model" }).nodes.map((n) => n.id);
    expect(ids).toContain("p-1");
    expect(ids).not.toContain("p-2");
    expect(measureElement(model.elements, pile)?.values).toEqual({});
    expect(runPackLint(model, activePackSet()).filter((f) => f.rule === "struct.pile_length_required")).toMatchObject([{ elementIds: ["p-2"], severity: "error" }]);
  });

  it("takes only measured piles off by circular section, maintaining schedule and body agreement", () => {
    const body = prismOf("p-1");
    for (const [path, mm] of [["diameter", body.width], ["pile_length", body.z1 - body.z0]] as const) {
      const field = STRUCTURAL_FIELD_PROVIDER.fields?.find((f) => f.path === path && f.classes.includes("struct.pile"));
      expect(field).toMatchObject({ group: "Dimensions", kind: "length", unit: "mm" });
      expect(field?.read?.(el("p-1"), { elements: model.elements })).toBeCloseTo(mm, 5);
    }
    const totals = takeoffTotals(model.elements).filter((t) => t.classId === "struct.pile");
    const sum = (key: string) => totals.filter((t) => t.measure.key === key).reduce((s, t) => s + t.value, 0);
    expect(sum("qto.count")).toBe(1);
    expect(sum("qto.length")).toBeCloseTo(12.192, 6);
    expect(sum("qto.area")).toBeCloseTo(Math.PI * 0.2032 ** 2, 6);
    expect(sum("qto.volume")).toBeCloseTo(Math.PI * 0.2032 ** 2 * 12.192, 6);
  });

  it("re-reads the type and rejects invalid overrides instead of reverting to the type", () => {
    const typed = run([
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_element_type", typeId: "deep", name: "Deep", forKinds: ["component"], values: { "struct.pile_length_mm": 9200 } },
      { type: "create_element", elementId: "p", typeId: "deep", levelId: "L1", kind: "component", category: "pile", classId: "struct.pile", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 400, depthMm: 400 } },
    ]);
    const pile = typed.elements.p!;
    const type = typed.elements.deep!;
    if (pile.kind !== "component" || type.kind !== "element_type") throw new Error("Expected a typed pile");
    const length = (els: ModelState["elements"]) => measureElement(els, els.p!)?.values["qto.length"];
    expect(length(typed.elements)).toBeCloseTo(9.2);
    const cleared = { ...typed, elements: { ...typed.elements, deep: { ...type, values: {} } } };
    expect(length(cleared.elements)).toBeUndefined();
    expect(runPackLint(cleared, activePackSet(), { ids: ["deep"] }).some((f) => f.rule === "struct.pile_length_required")).toBe(true);
    for (const value of [0, -1, Number.NaN, Infinity, "9000"]) {
      const elements = { ...typed.elements, p: { ...pile, values: { "struct.pile_length_mm": value } } };
      expect(length(elements)).toBeUndefined();
      expect(classSolidsOf(elements.p, { elements, floorMm: 0 }, activeClassRegistry(), "check")).toEqual([]);
    }
  });
});
