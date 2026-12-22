/**
 * @jest-environment node
 *
 * Foundation pedestals and piers (`struct.pedestal`). Before: a concrete pier on a footing could only be drawn as a
 * `struct.footing` (which hangs down from its top, so it was a box below the footing's top), as a steel
 * `struct.column` (which takes catalogue sections and no concrete volume), or as a generic component. Footing
 * schedules then listed it as a footing, a column on it was reported as having no footing below, and nothing
 * carried a height or top and bottom elevation.
 *
 * Fails on the code before it: the class, its parameters, body, quantity, plan graphics, fields, schedule and
 * load path did not exist.
 */
import { DEFAULT_SETTINGS, renderCalcBlock, asElementId, classSolidsOf, executeCommand, measureElement, planGraphicsContext, planGraphicsOf, takeoffTotals, withUpgradePolicy, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { activeClassRegistry, buildClassIndex } from "@permitzip/bim-kernel/registry";
import { installedFirstPartyPacks, PackSet, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { to } from "@permitzip/bim-units";
import { footingFor, foundationCallout } from "../src/foundation-annotation";
import { FOOTING_SCHEDULE, SPREAD_FOOTING_SHEET_ID, PEDESTAL_SCHEDULE, STRUCTURAL_BODIES, STRUCTURAL_CLASSES, STRUCTURAL_FIELD_PROVIDER, STRUCTURAL_SCHEDULE_TEMPLATES, STRUCT_PARAMETER_SET, structuralLoadPath } from "../src";

const FT = 304.8;
const IN = 25.4;
const SET = PackSet.create([...installedFirstPartyPacks()]);
const inPack = <R>(fn: () => R): R => withPackSet(SET, fn);

function run(commands: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let model: ModelState = { modelId: "pedestals", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      for (const command of commands) {
        const res = executeCommand(model, command);
        if (!res.ok) throw new Error(`${command.type} failed: ${res.error.message}`);
        model = { ...res.model, revision: (model.revision + 1) as Revision };
      }
      return model;
    },
  );
}

/** Level 1 at 0 and Level 2 at 14 ft. A 6 ft pad, 18 in. thick, its top 30 in. down; on it a 24 in. square pier 30 in. tall and a W10X33 column on the pier. A second, round, pier stands on no footing. */
const base: Command[] = [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 14 * FT },
  { type: "create_element", elementId: "f1", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: { x: 0, y: 0 } }, baseOffsetMm: -30 * IN, size: { widthMm: 6 * FT, depthMm: 6 * FT }, values: { mark: "F1", "struct.footing_thickness_mm": 18 * IN } },
  { type: "create_element", elementId: "pd1", levelId: "L1", kind: "component", category: "pedestal", classId: "struct.pedestal", placement: { kind: "point", position: { x: 0, y: 0 } }, baseOffsetMm: -30 * IN, size: { widthMm: 24 * IN, depthMm: 24 * IN }, values: { mark: "PD1", "struct.pedestal_height_mm": 30 * IN } },
  { type: "create_element", elementId: "pd2", levelId: "L1", kind: "component", category: "pedestal", classId: "struct.pedestal", placement: { kind: "point", position: { x: 20 * FT, y: 0 } }, baseOffsetMm: -30 * IN, size: { widthMm: 24 * IN, depthMm: 24 * IN }, values: { mark: "PD2", "struct.pedestal_shape": "round", "struct.pedestal_height_mm": 30 * IN } },
  { type: "create_element", elementId: "c1", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 0, y: 0 } }, topLevelId: "L2", values: { "struct.section": "W10X33" } } as Command,
];
const model = run(base);

const el = (id: string, m: ModelState = model): BimElement => {
  const e = m.elements[id];
  if (!e) throw new Error(`${id} missing`);
  return e;
};
const field = (path: string, cls = "struct.pedestal") => {
  const f = STRUCTURAL_FIELD_PROVIDER.fields?.find((x) => x.path === path && x.classes.includes(cls));
  if (!f?.read) throw new Error(`no field ${path}`);
  return f;
};
const read = (path: string, id: string, m: ModelState = model) => field(path).read!(el(id, m), { elements: m.elements });
function prismOf(id: string, m: ModelState = model) {
  const parts = classSolidsOf(el(id, m), { elements: m.elements, floorMm: 0 }, activeClassRegistry());
  expect(parts).toHaveLength(1);
  const shape = parts?.[0]?.shape;
  if (shape?.form !== "prism") throw new Error(`${id}: no prism`);
  return shape;
}

describe("foundation pedestals: class and kind", () => {
  it("is its own class, apart from footings and columns, written as an IfcFooting", () => {
    const cls = STRUCTURAL_CLASSES.find((c) => c.id === "struct.pedestal");
    expect(cls).toMatchObject({ ifc: { entity: "IfcFooting", predefinedType: "USERDEFINED", objectType: "PEDESTAL" }, drawsUnder: "structure" });
    expect(cls?.parent).toBeUndefined();
    const registry = activeClassRegistry();
    expect(registry.ancestors("struct.pedestal")).not.toContain("struct.footing");
    expect(registry.ancestors("struct.pedestal")).not.toContain("struct.column");
    const index = buildClassIndex(registry, model);
    expect(index.classesOf(asElementId("pd1"))).toContain("struct.pedestal");
    expect(index.classesOf(asElementId("pd1"))).not.toContain("struct.footing");
    expect(index.classesOf(asElementId("f1"))).not.toContain("struct.pedestal");
    expect(index.classesOf(asElementId("c1"))).not.toContain("struct.pedestal");
    expect(STRUCTURAL_BODIES.map((b) => b.classId)).toContain("struct.pedestal");
  });

  it("declares its height and shape parameters on the pedestal class only", () => {
    for (const key of ["struct.pedestal_height_mm", "struct.pedestal_shape"]) {
      expect(STRUCT_PARAMETER_SET.parameters.find((p) => p.key === key)?.classes).toEqual(["struct.pedestal"]);
    }
    expect(STRUCT_PARAMETER_SET.parameters.find((p) => p.key === "struct.pedestal_height_mm")).toMatchObject({ kind: "length", unit: "mm" });
  });
});

describe("column keys over a pedestal", () => {
  it("labels the supporting pad and its elevation, never the intermediate pedestal", () => inPack(() => {
    expect(footingFor(model, el("c1"))).toEqual({ kind: "ok", footingId: "f1", how: "geometry" });
    expect(foundationCallout(model, el("c1"), "W10X33", "imperial").footing[0]).toBe(`F1 6'-0"X6'-0"X1'-6"`);
    expect(footingFor(model, { ...el("c1"), values: { "struct.footing": "pd1" } } as BimElement)).toEqual({ kind: "named_missing", name: "pd1" });
    const free = run(base.filter(c => !("elementId" in c && c.elementId === "f1")));
    expect(footingFor(free, el("c1", free))).toEqual({ kind: "none" });
  }));
});

describe("foundation pedestals: geometry", () => {
  it("draws a rectangular pedestal from its bottom up by its height, in plan size", () => {
    const body = prismOf("pd1");
    expect(body.z0).toBeCloseTo(-30 * IN, 6);
    expect(body.z1).toBeCloseTo(0, 6);
    const xs = body.outline.map((p) => p.x);
    const ys = body.outline.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(24 * IN, 6);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(24 * IN, 6);
  });

  it("turns a rectangular pedestal by its rotation", () => {
    const rotated = run([...base.slice(0, 2), { ...(base[3] as Extract<Command, { type: "create_element" }>), size: { widthMm: 40 * IN, depthMm: 20 * IN }, placement: { kind: "point", position: { x: 0, y: 0 }, rotationDeg: 90 } }]);
    const body = prismOf("pd1", rotated);
    const xs = body.outline.map((p) => p.x);
    const ys = body.outline.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(20 * IN, 5);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(40 * IN, 5);
  });

  it("draws a round pedestal on a circle of its width as diameter", () => {
    const body = prismOf("pd2");
    for (const p of body.outline) expect(Math.hypot(p.x - 20 * FT, p.y)).toBeCloseTo(12 * IN, 6);
    expect(body.outline.length).toBeGreaterThanOrEqual(24);
    expect(body.z1 - body.z0).toBeCloseTo(30 * IN, 6);
  });

  it("states elevations from its level and offset, and moves with its level", () => {
    expect(read("bottom_elevation", "pd1")).toBeCloseTo(-30 * IN, 6);
    expect(read("top_elevation", "pd1")).toBeCloseTo(0, 6);
    const raised = run([...base, { type: "update_level", levelId: "L1", elevationMm: 1000 } as Command]);
    expect(read("bottom_elevation", "pd1", raised)).toBeCloseTo(1000 - 30 * IN, 6);
    expect(read("top_elevation", "pd1", raised)).toBeCloseTo(1000, 6);
  });

  it("draws no body, quantity or elevation for a pedestal with no stated positive height", () => {
    const d = el("pd1");
    for (const value of [undefined, 0, -5, Number.NaN, Infinity, "30"]) {
      const bad = { ...d, values: { mark: "PD1", ...(value === undefined ? {} : { "struct.pedestal_height_mm": value }) } } as BimElement;
      const elements = { ...model.elements, pd1: bad };
      expect(classSolidsOf(bad, { elements, floorMm: 0 }, activeClassRegistry())).toBeNull();
      expect(measureElement(elements, bad)?.values ?? {}).toEqual({});
      expect(field("pedestal_height").read!(bad, { elements })).toBeNull();
    }
  });

  it("takes the height and shape from its element type when it states none", () => {
    const typed = run([
      ...base.slice(0, 2),
      { type: "create_element_type", typeId: "pier-type", name: "Round pier", forKinds: ["component"], values: { "struct.pedestal_height_mm": 900, "struct.pedestal_shape": "round" } },
      { type: "create_element", elementId: "pd", typeId: "pier-type", levelId: "L1", kind: "component", category: "pedestal", classId: "struct.pedestal", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 500, depthMm: 500 } },
    ]);
    expect(prismOf("pd", typed).z1 - prismOf("pd", typed).z0).toBeCloseTo(900, 6);
    expect(measureElement(typed.elements, el("pd", typed))?.values["qto.volume"]).toBeCloseTo(Math.PI * 0.25 ** 2 * 0.9, 6);
  });
});

describe("foundation pedestals: quantities and schedules", () => {
  it("measures rectangular concrete volume as width × depth × height", () => {
    const v = measureElement(model.elements, el("pd1"))?.values;
    expect(v?.["qto.count"]).toBe(1);
    expect(v?.["qto.height"]).toBeCloseTo(0.762, 6);
    expect(v?.["qto.area"]).toBeCloseTo(0.6096 ** 2, 6);
    expect(v?.["qto.volume"]).toBeCloseTo(0.6096 ** 2 * 0.762, 6);
  });

  it("measures a round pedestal on its true circle", () => {
    expect(measureElement(model.elements, el("pd2"))?.values["qto.volume"]).toBeCloseTo(Math.PI * 0.3048 ** 2 * 0.762, 6);
  });

  it("counts a pedestal once and keeps its concrete out of the footing's", () => {
    const totals = takeoffTotals(model.elements);
    const volume = (classId: string) => totals.filter((t) => t.classId === classId && t.measure.key === "qto.volume").reduce((s, t) => s + t.value, 0);
    expect(volume("struct.pedestal")).toBeCloseTo(0.6096 ** 2 * 0.762 + Math.PI * 0.3048 ** 2 * 0.762, 6);
    expect(volume("struct.footing_pad")).toBeCloseTo(1.8288 ** 2 * 0.4572, 6);
  });

  it("is in its own schedule and absent from the footing schedule", () => {
    expect(PEDESTAL_SCHEDULE.source).toEqual({ kind: "classes", classes: ["struct.pedestal"], includeSubclasses: true });
    expect(FOOTING_SCHEDULE.source).toMatchObject({ classes: ["struct.footing"] });
    expect(activeClassRegistry().ancestors("struct.pedestal")).not.toContain("struct.footing");
    expect(STRUCTURAL_SCHEDULE_TEMPLATES.map((t) => t.item.key)).toContain("pedestal_schedule");
    // Every column the schedule shows is one the pedestal class (or the quantity reader) answers.
    const paths = PEDESTAL_SCHEDULE.columns.map((c) => (c.kind === "field" ? c.path : ""));
    for (const path of paths.filter((p) => !p.startsWith("qto.") && p !== "mark")) expect(STRUCTURAL_FIELD_PROVIDER.fields?.some((f) => f.path === path && f.classes.includes("struct.pedestal"))).toBe(true);
  });

  it("tells a pedestal from a footing in the foundation role field", () => {
    const role = (id: string) => STRUCTURAL_FIELD_PROVIDER.fields?.find((f) => f.path === "foundation_role")?.read?.(el(id), { elements: model.elements });
    expect(role("pd1")).toBe("Pedestal");
    expect(role("f1")).toBe("Footing");
  });
});

describe("foundation pedestals: plan graphics", () => {
  const ctx = planGraphicsContext(model, { levelId: "L1", scale: 48, discipline: "structure", detail: "medium", drawing: "view" });

  it("draws a solid rectangular outline with its mark and size", () => {
    const g = planGraphicsOf(el("pd1"), ctx);
    expect(g).toContainEqual(expect.objectContaining({ form: "polyline", closed: true }));
    expect(g?.find((x) => x.form === "polyline")).not.toHaveProperty("dash", "hidden");
    expect(g).toContainEqual(expect.objectContaining({ form: "tag_place", text: expect.stringContaining("PD1") }));
  });

  it("draws a round pedestal as a full circle of its radius", () => {
    expect(planGraphicsOf(el("pd2"), ctx)).toContainEqual(expect.objectContaining({ form: "arc", center: { x: 20 * FT, y: 0 }, radiusMm: 12 * IN, sweepDeg: 360 }));
  });

  it("draws nothing for a pedestal with no height, as it has no body", () => {
    const bare = { ...el("pd1"), values: { mark: "PD1" } } as BimElement;
    expect(planGraphicsOf(bare, { ...ctx, elements: { ...model.elements, pd1: bare } })).toBeNull();
  });
});

describe("foundation pedestals: relationships and load path", () => {
  it("lets a column bear on the pedestal and passes its load to the footing under it", () => {
    const r = inPack(() => structuralLoadPath(model));
    expect(r.columns.find((c) => c.id === "c1")?.bearsOn).toEqual({ kind: "pedestal", id: "pd1" });
    const f = r.footings.find((x) => x.id === "f1");
    const p = r.pedestals.find((x) => x.id === "pd1");
    expect(f?.columnIds).toEqual(["c1"]);
    expect(p?.columnIds).toEqual(["c1"]);
    const column = r.columns.find((c) => c.id === "c1")!;
    expect(to(f!.load.total, "lbf")).toBeCloseTo(to(column.load.total, "lbf"), 6);
    expect(to(f!.load.total, "lbf")).toBeGreaterThan(0);
  });

  it("routes a short pier through the contact at the column base, independent of insertion order", () => {
    const short = base.map((cmd) => {
      if (cmd.type !== "create_element") return cmd;
      if (cmd.elementId === "f1") return { ...cmd, baseOffsetMm: -300 };
      if (cmd.elementId === "pd1") return { ...cmd, baseOffsetMm: -300, values: { mark: "PD1", "struct.pedestal_height_mm": 300 } };
      return cmd;
    });
    for (const commands of [short, [...short.slice(0, 2), ...short.slice(2).reverse()]]) {
      const m = run(commands);
      const path = inPack(() => structuralLoadPath(m));
      expect(path.columns.find(c => c.id === "c1")?.bearsOn?.id).toBe("pd1");
      expect(read("supported_columns", "pd1", m)).toContain("c1");
      expect(path.footings.map(f => f.id)).toEqual(["f1"]);
    }
  });

  it("finds the far end of a joined footing but never its missing corner", () => {
    // The surviving pad keeps its original size. Its local outline extends 9.2 m and has a notch on the left.
    const shape = JSON.stringify([[-9200, -900], [9200, -900], [9200, 900], [-8000, 900], [-8000, -350], [-9200, -350]]);
    for (const rotationDeg of [0, 180]) {
      const m = run(base.map((cmd): Command => cmd.type === "create_element" && cmd.elementId === "f1"
        ? { ...cmd, placement: { kind: "point", position: { x: 8500, y: 0 }, rotationDeg },
            values: { mark: "F1", "struct.footing_thickness_mm": 18 * IN, "struct.footing_outline": shape } }
        : cmd));
      const supported = rotationDeg === 180;
      expect(inPack(() => read("footing_below", "pd1", m))).toBe(supported ? "F1" : null);
      expect(inPack(() => structuralLoadPath(m)).footings[0]?.columnIds).toEqual(supported ? ["c1"] : []);
      expect(runPackLint(m, SET).filter(f => f.rule === "struct.footing_unsupported")).toHaveLength(supported ? 0 : 1);
    }
  });

  it("keeps a pedestal without a footing from clearing the missing support warning", () => {
    const floating = run(base.filter(c => c.type !== "create_element" || c.elementId !== "f1"));
    expect(runPackLint(floating, SET).filter(f => f.rule === "struct.footing_unsupported")).toHaveLength(1);
    expect(inPack(() => structuralLoadPath(floating)).columns.find(c => c.id === "c1")?.bearsOn).toBeNull();
  });

  it("refuses a direct-column spread footing check where a pedestal carries the reaction", () => {
    const result = inPack(() => renderCalcBlock(model, {
      template: SPREAD_FOOTING_SHEET_ID,
      options: { allowable_bearing_psf: 2000, bars_x_size: "#5", bars_x_count: 6 },
    }, asElementId("f1")));
    expect(result.unresolved).toContain(SPREAD_FOOTING_SHEET_ID);
    expect(result.text).toMatch(/pedestal/i);
  });

  it("does not report a column on a pedestal as having no footing", () => {
    expect(runPackLint(model, SET).filter((f) => f.rule === "struct.footing_unsupported")).toEqual([]);
  });

  it("reports which footing is under a pedestal and which columns it carries", () => {
    expect(inPack(() => read("footing_below", "pd1"))).toBe("F1");
    expect(inPack(() => read("supported_columns", "pd1"))).toEqual(expect.stringContaining("c1"));
    expect(read("footing_below", "pd2")).toBeNull();
    expect(read("supported_columns", "pd2")).toBeNull();
  });

  it("does not put a pedestal under a footing whose top is out of reach", () => {
    const high = run(base.map((c) => (c.type === "create_element" && c.elementId === "pd1" ? { ...c, baseOffsetMm: 20 * FT } : c)));
    expect(read("footing_below", "pd1", high)).toBeNull();
  });

  it("follows the pedestal when it moves off the column", () => {
    const moved = run([...base, { type: "set_element_placement", elementId: "pd1", placement: { kind: "point", levelId: "L1", position: { x: 10 * FT, y: 0 }, offsetMm: -30 * IN } } as Command]);
    expect(inPack(() => structuralLoadPath(moved)).columns.find((c) => c.id === "c1")?.bearsOn).toBeNull();
    expect(runPackLint(moved, SET).filter((f) => f.rule === "struct.footing_unsupported")).toHaveLength(1);
  });
});

describe("foundation pedestals: persistence and edits", () => {
  it("survives a JSON round trip unchanged", () => {
    const again = JSON.parse(JSON.stringify(model.elements)) as ModelState["elements"];
    expect(again.pd1).toEqual(model.elements.pd1);
    expect(measureElement(again, again.pd2!)?.values["qto.volume"]).toBeCloseTo(Math.PI * 0.3048 ** 2 * 0.762, 6);
  });

  it("edits its height, and the body and volume follow", () => {
    const taller = run([...base, { type: "set_element_values", elementIds: ["pd1"], values: { "struct.pedestal_height_mm": 40 * IN } } as Command]);
    expect(prismOf("pd1", taller).z1 - prismOf("pd1", taller).z0).toBeCloseTo(40 * IN, 6);
    expect(measureElement(taller.elements, el("pd1", taller))?.values["qto.volume"]).toBeCloseTo(0.6096 ** 2 * 1.016, 6);
    expect(read("top_elevation", "pd1", taller)).toBeCloseTo(10 * IN, 6);
  });
});
