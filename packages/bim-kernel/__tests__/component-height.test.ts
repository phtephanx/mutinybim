/**
 * @jest-environment node
 *
 * Furniture and casework keep a height of their own (`Component.height`), from their base (their point
 * placement's offset). A piece without one is drawn as it always was: 760 mm (furniture) or 900 mm (casework)
 * from its floor, and 900 mm in the mesh export. Stored values a reader can't draw (zero, negative, not a number,
 * over 100 m, or a newer peer's text) are read as no height. Ceilings, finishes and footings keep none.
 *
 * Fails on main: `create_element` drops the height, `set_element_placement` refuses one on a component, and the
 * mesh export draws every component 900 mm tall from its floor.
 */
import {
  asElementId,
  componentBaseMm,
  componentBoxSpanMm,
  componentHeightMm,
  storedComponentHeightMm,
  type Component,
  type ModelState,
} from "../src";
import { extractExportScene } from "../src/formats";
import { element, twoLevels, type Log } from "./a13a-fixtures";

const component = (m: ModelState, id: string): Component => {
  const el = element(m, id);
  if (el.kind !== "component") throw new Error(`${id} is a ${el.kind}`);
  return el;
};

function room(): Log {
  const m = twoLevels("component-height");
  m.ok({ type: "create_element", elementId: "table", levelId: "L1", kind: "component", category: "furniture", label: "Table", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 1800, depthMm: 900, heightMm: 740 } });
  m.ok({ type: "create_element", elementId: "upper", levelId: "L2", kind: "component", category: "casework", label: "Upper", placement: { kind: "point", position: { x: 3000, y: 0 } }, baseOffsetMm: 1400, size: { widthMm: 1200, depthMm: 350, heightMm: 700 } });
  m.ok({ type: "create_element", elementId: "desk", levelId: "L1", kind: "component", category: "furniture", label: "Desk", placement: { kind: "point", position: { x: 6000, y: 0 } }, baseOffsetMm: 300, size: { widthMm: 1500, depthMm: 750 } });
  m.ok({ type: "create_element", elementId: "pad", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: { x: 9000, y: 0 } }, size: { widthMm: 1500, depthMm: 1500, heightMm: 500 } });
  return m;
}

/** The mesh export's vertical extent for one element, mm above project zero. */
function exportedZ(m: ModelState, id: string): readonly [number, number] {
  const scene = extractExportScene(m, { kind: "elements", ids: [asElementId(id)] }, { centerAtOrigin: false });
  if (!scene.boundsMm) throw new Error(`${id} exported nothing`);
  return [scene.boundsMm.min[2], scene.boundsMm.max[2]];
}

describe("a component's own height", () => {
  it("reads world elevations from the component datum, retaining legacy and non-box behavior", () => {
    const m = room().head;
    expect(componentBoxSpanMm(component(m, "upper"), 4000)).toEqual({ bottomMm: 5400, topMm: 6100 });
    expect(componentBoxSpanMm(component(m, "desk"), 0)).toEqual({ bottomMm: 0, topMm: 760 });
    expect(componentBoxSpanMm(component(m, "pad"), 0)).toBeNull();
  });

  it("is stored for furniture and casework that state one, and not for a piece that doesn't", () => {
    const m = room().head;
    expect(component(m, "table").height).toBe(740);
    expect(component(m, "upper").height).toBe(700);
    expect(component(m, "desk").height).toBeUndefined();
  });

  it("is never stored on a footing, whose height isn't its own (as before, the size's height is not read)", () => {
    expect(component(room().head, "pad").height).toBeUndefined();
  });

  it("draws a piece with a height from its base, and one without at the category's height from its floor", () => {
    const m = room().head;
    expect([componentBaseMm(component(m, "upper")), componentHeightMm(component(m, "upper"))]).toEqual([1400, 700]);
    // The desk's placement says 300 mm up, but it keeps no height of its own: drawn from its floor, as always.
    expect([componentBaseMm(component(m, "desk")), componentHeightMm(component(m, "desk"))]).toEqual([0, 760]);
  });

  it("only assigns a fallback height to a category that draws a box", () => {
    const height = (category: string) => componentHeightMm({ category });
    expect(["furniture", "casework", "ceiling", "floor_finish"].map(height)).toEqual([760, 900, 20, 10]);
    expect(["curtain_panel", "mullion", "footing", "firm:custom", "constructor"].map(height)).toEqual([null, null, null, null, null]);
  });

  it("exports the same box to a mesh: its own height from its base, else 900 from its floor, as before", () => {
    const m = room().head;
    expect(exportedZ(m, "table")).toEqual([0, 740]);
    expect(exportedZ(m, "upper")).toEqual([4000 + 1400, 4000 + 1400 + 700]);
    expect(exportedZ(m, "desk")).toEqual([0, 900]);
  });

  it.each([
    ["zero", 0],
    ["negative", -750],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["over 100 m", 100_001],
    ["a newer peer's text", "tall"],
  ])("reads a stored height that is %s as none", (_what, height) => {
    const m = room().head;
    const odd = { ...component(m, "upper"), height } as unknown as Component;
    expect(storedComponentHeightMm(odd)).toBeNull();
    expect(componentHeightMm(odd)).toBe(900);
    expect(componentBaseMm(odd)).toBe(0);
  });

  it("keeps a category it doesn't draw undrawn, height or not", () => {
    const m = room().head;
    const curb = { ...component(m, "table"), category: "curb" } as Component;
    expect(componentHeightMm(curb)).toBeNull();
  });
});

describe("editing a component's height", () => {
  it("sets a new height with set_element_placement and keeps the base", () => {
    const m = room();
    const upper = component(m.head, "upper");
    if (upper.placement?.kind !== "point") throw new Error("no point");
    m.ok({ type: "set_element_placement", elementId: "upper", placement: upper.placement, heightMm: 850 });
    expect(component(m.head, "upper").height).toBe(850);
    expect(componentBaseMm(component(m.head, "upper"))).toBe(1400);
  });

  it("refuses a height on a footing, which keeps none of its own", () => {
    const m = room();
    const pad = component(m.head, "pad");
    if (pad.placement?.kind !== "point") throw new Error("no point");
    expect(m.refused({ type: "set_element_placement", elementId: "pad", placement: pad.placement, heightMm: 600 })).toMatch(/keeps no height of its own/);
  });

  it("refuses a height of zero or less, or over 100 m, before it reaches the model", () => {
    const m = room();
    const table = component(m.head, "table");
    if (table.placement?.kind !== "point") throw new Error("no point");
    for (const heightMm of [0, -10, 100_001]) expect(m.refused({ type: "set_element_placement", elementId: "table", placement: table.placement, heightMm })).toBeTruthy();
    expect(component(m.head, "table").height).toBe(740);
  });

  it("takes a type's height when a piece is given that type", () => {
    const m = room();
    m.ok({ type: "create_element_type", typeId: "tall-case", name: "Tall cabinet", forKinds: ["component"], size: { widthMm: 600, depthMm: 600, heightMm: 2100 } });
    m.ok({ type: "set_element_type", elementIds: ["desk"], typeId: "tall-case" });
    expect(component(m.head, "desk")).toMatchObject({ height: 2100, size: { x: 600, y: 600 } });
    m.ok({ type: "set_element_type", elementIds: ["pad"], typeId: "tall-case" });
    expect(component(m.head, "pad").height).toBeUndefined();
  });
  it.each(["imperial", "metric"] as const)("explains a height that rounds to 0 in %s on create, edit and retype", (unitSystem) => {
    const m = room();
    if (unitSystem === "metric") m.ok({ type: "set_model_unit_system", expected: "imperial", unitSystem });
    const reason = unitSystem === "metric" ? /at least 0\.1 mm.*0\.04 mm rounds to 0/ : /at least 0\.004".*entered height rounds to 0/;
    expect(m.refused({ type: "create_element", elementId: "tiny", levelId: "L1", kind: "component", category: "furniture", placement: { kind: "point", position: { x: 0, y: 5000 } }, size: { widthMm: 500, depthMm: 500, heightMm: 0.04 } })).toMatch(reason);
    const table = component(m.head, "table");
    if (table.placement?.kind !== "point") throw new Error("no point");
    expect(m.refused({ type: "set_element_placement", elementId: "table", placement: table.placement, heightMm: 0.04 })).toMatch(reason);
    m.ok({ type: "create_element_type", typeId: "flat", name: "Flat", forKinds: ["component"], size: { widthMm: 600, depthMm: 600, heightMm: 0.04 } });
    expect(m.refused({ type: "set_element_type", elementIds: ["table"], typeId: "flat" })).toMatch(reason);
    expect(component(m.head, "table").height).toBe(740);
    // 0.05 rounds up to 0.1, which is a height.
    m.ok({ type: "set_element_placement", elementId: "table", placement: table.placement, heightMm: 0.05 });
    expect(component(m.head, "table").height).toBe(0.1);
  });
});

/** An older piece: an offset that was never drawn, and no height of its own. */
function older(): Log {
  const m = twoLevels("component-height-older");
  m.ok({ type: "create_element", elementId: "old", levelId: "L2", kind: "component", category: "furniture", label: "Old", placement: { kind: "point", position: { x: 0, y: 0 } }, baseOffsetMm: 760, size: { widthMm: 1500, depthMm: 750 } });
  m.ok({ type: "create_element", elementId: "old-case", levelId: "L1", kind: "component", category: "casework", label: "Old case", placement: { kind: "point", position: { x: 3000, y: 0 } }, baseOffsetMm: 900, size: { widthMm: 600, depthMm: 600 } });
  m.ok({ type: "create_element_type", typeId: "tall-case", name: "Tall cabinet", forKinds: ["component"], size: { widthMm: 600, depthMm: 600, heightMm: 2100 } });
  return m;
}

const pointOf = (c: Component) => {
  if (c.placement?.kind !== "point") throw new Error(`${c.id} has no point placement`);
  return c.placement;
};

describe("giving an older piece its first height keeps it where it was drawn", () => {
  it("draws the older piece from its floor before any edit, whatever offset it stores", () => {
    const m = older().head;
    expect(exportedZ(m, "old")).toEqual([4000, 4900]);
    expect(componentBaseMm(component(m, "old-case"))).toBe(0);
  });

  it("set_element_placement with a height and the same placement starts it at its floor, not its old offset", () => {
    const m = older();
    m.ok({ type: "set_element_placement", elementId: "old", placement: pointOf(component(m.head, "old")), heightMm: 800 });
    const old = component(m.head, "old");
    expect(old.height).toBe(800);
    expect(pointOf(old).offsetMm).toBe(0);
    expect(exportedZ(m.head, "old")).toEqual([4000, 4800]);
  });

  it("set_element_placement that also gives a new offset takes that offset as the base", () => {
    const m = older();
    m.ok({ type: "set_element_placement", elementId: "old", placement: { ...pointOf(component(m.head, "old")), offsetMm: 1400 }, heightMm: 700 });
    expect(componentBaseMm(component(m.head, "old"))).toBe(1400);
    expect(exportedZ(m.head, "old")).toEqual([5400, 6100]);
  });

  it("a piece that already has a height keeps its offset when only its height changes", () => {
    const m = older();
    m.ok({ type: "set_element_placement", elementId: "old", placement: { ...pointOf(component(m.head, "old")), offsetMm: 1400 }, heightMm: 700 });
    m.ok({ type: "set_element_placement", elementId: "old", placement: pointOf(component(m.head, "old")), heightMm: 900 });
    expect(componentBaseMm(component(m.head, "old"))).toBe(1400);
  });

  it("a retype to a type with a height starts it at its floor, not its old offset", () => {
    const m = older();
    m.ok({ type: "set_element_type", elementIds: ["old-case"], typeId: "tall-case" });
    const c = component(m.head, "old-case");
    expect(c.height).toBe(2100);
    expect(pointOf(c).offsetMm).toBe(0);
    expect(exportedZ(m.head, "old-case")).toEqual([0, 2100]);
  });

  it("one undo of either edit puts the older piece back as it was: no height, its old offset, drawn from its floor", () => {
    const m = older();
    const before = { old: component(m.head, "old"), oldCase: component(m.head, "old-case") };
    const edit = m.ok({ type: "set_element_placement", elementId: "old", placement: pointOf(before.old), heightMm: 800 });
    const retype = m.ok({ type: "set_element_type", elementIds: ["old-case"], typeId: "tall-case" });
    m.ok({ type: "undo", revision: retype.revision });
    expect(component(m.head, "old-case").height).toBeUndefined();
    expect(pointOf(component(m.head, "old-case")).offsetMm).toBe(900);
    expect(component(m.head, "old-case").typeId).toBe(before.oldCase.typeId);
    m.ok({ type: "undo", revision: edit.revision });
    expect(component(m.head, "old").height).toBeUndefined();
    expect(pointOf(component(m.head, "old")).offsetMm).toBe(760);
    expect(exportedZ(m.head, "old")).toEqual([4000, 4900]);
  });
});
