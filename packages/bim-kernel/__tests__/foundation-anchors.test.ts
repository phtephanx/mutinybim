/** @jest-environment node */
import { asElementId, commandSchema, executeCommand, withUpgradePolicy, anchorStatus, anchoredTo, foundationsOf, supportedBy, type BimElement } from "../src";
import { readCoreElement } from "../src/elements/read";
import { placementIndex } from "../src/placement/anchor-index";
import { Log, element, twoLevels } from "./a13a-fixtures";

/** A synthetic frame: grids 1 and 2 (vertical) and A and B (horizontal), columns C1 and C2, pad footings F1 and F2. */
function frame(): Log {
  const m = twoLevels("foundation-anchors");
  const grid = (id: string, label: string, x0: number, y0: number, x1: number, y1: number) =>
    m.ok({ type: "create_element", kind: "grid", elementId: id, label, levelId: "L1", placement: { kind: "line", start: { x: x0, y: y0 }, end: { x: x1, y: y1 } } });
  grid("g1", "1", 0, -2000, 0, 12000);
  grid("g2", "2", 6000, -2000, 6000, 12000);
  grid("gA", "A", -2000, 0, 8000, 0);
  grid("gB", "B", -2000, 5000, 8000, 5000);
  for (const [id, x] of [["C1", 0], ["C2", 6000]] as const) {
    m.ok({ type: "create_element", kind: "column", elementId: id, levelId: "L1", placement: { kind: "point", position: { x, y: 0 } } });
  }
  for (const [id, x] of [["F1", 0], ["F2", 6000]] as const) {
    m.ok({ type: "create_element", kind: "component", category: "footing", classId: "struct.footing_pad", elementId: id, levelId: "L1", size: { widthMm: 1500, depthMm: 1500 }, placement: { kind: "point", position: { x, y: 0 } } });
  }
  return m;
}

const place = (id: string, x: number, y: number) => ({ type: "set_element_placement", elementId: id, placement: { kind: "point", levelId: "L1", position: { x, y }, offsetMm: 0, rotationDeg: 0 } });
const moveGrid = (id: string, x0: number, y0: number, x1: number, y1: number) => ({
  type: "set_element_placement", elementId: id,
  placement: { kind: "line", levelId: "L1", start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
});
const pos = (m: Log, id: string) => {
  const el = element(m.head, id);
  if (el.kind !== "component" && el.kind !== "column") throw new Error("not a point element");
  return el.position;
};
const footingPos = (m: Log, id: string) => {
  const el = element(m.head, id);
  if (el.kind !== "component") throw new Error("not a component");
  return { flat: el.position, placement: el.placement?.kind === "point" ? el.placement.position : null };
};

describe("set_element_anchor: the footing follows its anchor", () => {
  it("follows a column that is moved, mirrors its placement, and one undo restores column and footing", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1" } });
    const cs = m.ok(place("C1", 500, 250));
    expect(footingPos(m, "F1")).toEqual({ flat: { x: 500, y: 250 }, placement: { x: 500, y: 250 } });
    // The footing is part of the same changeset as the column edit, so one undo takes both back.
    expect(cs.elements.map((e: BimElement) => e.id).sort()).toEqual(["C1", "F1"]);
    m.ok({ type: "undo", revision: cs.revision });
    expect(pos(m, "C1")).toEqual({ x: 0, y: 0 });
    expect(footingPos(m, "F1")).toEqual({ flat: { x: 0, y: 0 }, placement: { x: 0, y: 0 } });
    expect(anchorStatus(m.head.elements, "F1" as never).state).toBe("attached");
  });

  it("keeps an eccentric offset, and holdPosition attaches a footing where it already stands", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1", dx: 300, dy: -200 } });
    expect(footingPos(m, "F1").flat).toEqual({ x: 300, y: -200 });
    m.ok(place("C1", 1000, 1000));
    expect(footingPos(m, "F1").flat).toEqual({ x: 1300, y: 800 });
    // F2 is at (6000, 0): attach it to C1 in place, so the offset is worked out, not applied.
    m.ok({ type: "set_element_anchor", elementId: "F2", anchor: { kind: "element", id: "C1" }, holdPosition: true });
    expect(footingPos(m, "F2").flat).toEqual({ x: 6000, y: 0 });
    expect(element(m.head, "F2")).toMatchObject({ anchor: { kind: "element", id: "C1", dx: 5000, dy: -1000 } });
    m.ok(place("C1", 1500, 1000));
    expect(footingPos(m, "F2").flat).toEqual({ x: 6500, y: 0 });
    expect(m.refused({ type: "set_element_anchor", elementId: "F2", anchor: { kind: "element", id: "C1", dx: 5 }, holdPosition: true })).toMatch(/leave dx and dy out/);
  });

  it("anchors at a grid intersection and follows when either grid line moves", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F2", anchor: { kind: "grid_intersection", gridIds: ["g2", "gB"] } });
    expect(footingPos(m, "F2").flat).toEqual({ x: 6000, y: 5000 });
    m.ok(moveGrid("g2", 6500, -2000, 6500, 12000));
    expect(footingPos(m, "F2").flat).toEqual({ x: 6500, y: 5000 });
    m.ok(moveGrid("gB", -2000, 5400, 8000, 5400));
    expect(footingPos(m, "F2").flat).toEqual({ x: 6500, y: 5400 });
    expect(anchoredTo(m.head.elements, "g2" as never)).toEqual(["F2"]);
  });

  it("tracks the source chain and supports for concurrent previews", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1" } });
    const preview = (command: unknown) => withUpgradePolicy(() => true, () => executeCommand(m.head, commandSchema.parse(command)));
    const anchor = preview({ type: "set_element_anchor", elementId: "F2", anchor: { kind: "element", id: "F1" } });
    const supports = preview({ type: "set_element_supports", elementId: "F2", supports: ["C2"] });
    if (!anchor.ok || !supports.ok) throw new Error("Placement preview refused");
    expect(anchor.readSet).toMatchObject({ F1: element(m.head, "F1").version, C1: element(m.head, "C1").version });
    expect(supports.readSet).toMatchObject({ C2: element(m.head, "C2").version });
  });

  it("prints grid offsets in the selected units without changing coordinates", () => {
    const m = frame();
    const command = commandSchema.parse({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "grid_offset", gridId: "gB", alongMm: 609.6, offsetMm: 304.8 } });
    const run = () => withUpgradePolicy(() => true, () => executeCommand(m.head, command));
    const imperial = run();
    m.ok({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    const metric = run();
    if (!imperial.ok || !metric.ok) throw new Error("Grid anchor refused");
    expect(imperial.summary?.[0]).toContain(`2'-0" along grid line gB, 1'-0" off it`);
    expect(metric.summary?.[0]).toContain("610 mm along grid line gB, 305 mm off it");
    expect(element(imperial.model, "F1")).toEqual(element(metric.model, "F1"));
  });

  it("carries reverse links through moves, re-anchoring and undo without changing previous snapshots", () => {
    const m = frame();
    const c1 = asElementId("C1");
    const c2 = asElementId("C2");
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: c1 } });
    m.ok({ type: "set_element_supports", elementId: "F1", supports: [c1] });
    const before = m.head.elements;
    const cached = placementIndex(before);
    m.ok(place("C1", 200, 500));
    expect(placementIndex(m.head.elements)).toBe(cached);
    const edit = m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: c2 } });
    expect(anchoredTo(m.head.elements, c1)).toEqual([]);
    expect(anchoredTo(m.head.elements, c2)).toEqual(["F1"]);
    expect(anchoredTo(before, c1)).toEqual(["F1"]);
    expect(foundationsOf(m.head.elements, c1)).toEqual(["F1"]);
    m.ok({ type: "undo", revision: edit.revision });
    expect(anchoredTo(m.head.elements, c1)).toEqual(["F1"]);
    expect(anchoredTo(m.head.elements, c2)).toEqual([]);
  });

  it("grid_offset sits along and off one grid line, and follows it", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "grid_offset", gridId: "gB", alongMm: 3000, offsetMm: 400 } });
    // gB runs east from (-2000, 5000); "left" of an eastward line is +y.
    expect(footingPos(m, "F1").flat).toEqual({ x: 1000, y: 5400 });
    m.ok(moveGrid("gB", -2000, 6000, 8000, 6000));
    expect(footingPos(m, "F1").flat).toEqual({ x: 1000, y: 6400 });
  });

  it("dragging an anchored footing by hand keeps the anchor and becomes its offset", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1" } });
    m.ok({ type: "move_elements", ids: ["F1"], delta: { x: 250, y: 100 } });
    expect(element(m.head, "F1")).toMatchObject({ anchor: { kind: "element", id: "C1", dx: 250, dy: 100 } });
    m.ok(place("C1", 1000, 0));
    expect(footingPos(m, "F1").flat).toEqual({ x: 1250, y: 100 });
  });

  it("settles a chain: a pedestal on a footing on a column", () => {
    const m = frame();
    m.ok({ type: "create_element", kind: "component", category: "pedestal", elementId: "P1", levelId: "L1", size: { widthMm: 500, depthMm: 500 }, placement: { kind: "point", position: { x: 0, y: 0 } } });
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1" } });
    m.ok({ type: "set_element_anchor", elementId: "P1", anchor: { kind: "element", id: "F1", dy: 50 } });
    m.ok(place("C1", 400, 400));
    expect(footingPos(m, "F1").flat).toEqual({ x: 400, y: 400 });
    expect(footingPos(m, "P1").flat).toEqual({ x: 400, y: 450 });
  });
});

describe("a combined footing does not follow a column it merely supports", () => {
  it("is free by default; its centroid anchor is an explicit choice", () => {
    const m = frame();
    m.ok({ type: "create_element", kind: "component", category: "footing", classId: "struct.footing_pad", elementId: "CF", levelId: "L1", size: { widthMm: 7500, depthMm: 1500 }, placement: { kind: "point", position: { x: 3000, y: 0 } } });
    m.ok({ type: "set_element_supports", elementId: "CF", supports: ["C1", "C2"] });
    m.ok({ type: "set_element_anchor", elementId: "CF", anchor: { kind: "free" } });
    m.ok(place("C1", 400, 0));
    expect(footingPos(m, "CF").flat).toEqual({ x: 3000, y: 0 });
    expect(anchorStatus(m.head.elements, "CF" as never).state).toBe("free");
    // Supporting alone (no anchor at all) moves nothing either: F1 supports C1 but isn't anchored.
    m.ok({ type: "set_element_supports", elementId: "F1", supports: ["C1"] });
    m.ok(place("C1", 900, 0));
    expect(footingPos(m, "F1").flat).toEqual({ x: 0, y: 0 });
    // The person chooses the centroid: it follows the middle of both columns.
    m.ok({ type: "set_element_anchor", elementId: "CF", anchor: { kind: "centroid", ids: ["C1", "C2"] } });
    expect(footingPos(m, "CF").flat).toEqual({ x: 3450, y: 0 });
    m.ok(place("C2", 6900, 0));
    expect(footingPos(m, "CF").flat).toEqual({ x: 3900, y: 0 });
  });
});

describe("what happens when the anchor is deleted", () => {
  it("detaches in place keeping the last position and flags it; undo reattaches", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1", dx: 100 } });
    m.ok(place("C1", 700, 0));
    const del = m.ok({ type: "delete_elements", ids: ["C1"], policy: "refuse" });
    expect(footingPos(m, "F1").flat).toEqual({ x: 800, y: 0 });
    expect(anchorStatus(m.head.elements, "F1" as never)).toMatchObject({ state: "detached", lost: ["C1"] });
    // Detached means detached: nothing it used to follow can move it, and it can be anchored anew.
    m.ok({ type: "create_element", kind: "column", elementId: "C1", levelId: "L1", placement: { kind: "point", position: { x: 50, y: 50 } } });
    expect(footingPos(m, "F1").flat).toEqual({ x: 800, y: 0 });
    m.ok({ type: "undo", revision: m.log[m.log.length - 1]?.revision ?? 0 });
    m.ok({ type: "undo", revision: del.revision });
    expect(anchorStatus(m.head.elements, "F1" as never).state).toBe("attached");
    expect(footingPos(m, "F1").flat).toEqual({ x: 800, y: 0 });
  });

  it("detaches a grid-anchored footing when a grid line is deleted", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F2", anchor: { kind: "grid_intersection", gridIds: ["g2", "gB"] } });
    m.ok({ type: "delete_elements", ids: ["gB"], policy: "refuse" });
    expect(anchorStatus(m.head.elements, "F2" as never)).toMatchObject({ state: "detached", lost: ["gB"] });
    expect(footingPos(m, "F2").flat).toEqual({ x: 6000, y: 5000 });
  });
});

describe("refusals, each with its reason", () => {
  it("refuses parallel grid lines, a repeated grid line and a non-grid", () => {
    const m = frame();
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "grid_intersection", gridIds: ["g1", "g2"] } })).toMatch(/Grid lines 1 and 2 are parallel/);
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "grid_intersection", gridIds: ["g1", "g1"] } })).toMatch(/names each element once/);
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "grid_intersection", gridIds: ["g1", "C1"] } })).toMatch(/not a grid line/);
  });

  it("refuses an edit that would turn an anchored pair of grid lines parallel", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F2", anchor: { kind: "grid_intersection", gridIds: ["g2", "gB"] } });
    const before = m.head;
    expect(m.refused(moveGrid("gB", 6000, -2000, 6000, 12000))).toMatch(/F2 follows g2, gB, and after this edit it can't: Grid lines 2 and B are parallel/);
    expect(m.head).toBe(before);
  });

  it("refuses missing, self, line-kind and linked references", () => {
    const m = frame();
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "nope" } })).toMatch(/nope doesn't exist/);
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "F1" } })).toMatch(/anchored to itself/);
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "g1" } })).toMatch(/no single plan point/);
    expect(m.refused({ type: "set_element_anchor", elementId: "C1", anchor: { kind: "free" } })).toMatch(/column; anchors are for components/);
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: null })).toMatch(/no anchor to clear/);
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "linked:arch:2xyz" } })).toMatch(/linked model/);
  });

  it("refuses a dependency cycle, direct and through a chain", () => {
    const m = frame();
    m.ok({ type: "create_element", kind: "component", category: "pedestal", elementId: "P1", levelId: "L1", size: { widthMm: 500, depthMm: 500 }, placement: { kind: "point", position: { x: 0, y: 0 } } });
    m.ok({ type: "set_element_anchor", elementId: "P1", anchor: { kind: "element", id: "F1" } });
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "P1" } })).toMatch(/follow something that follows it \(F1 -> P1 -> F1\)/);
    m.ok({ type: "set_element_anchor", elementId: "F2", anchor: { kind: "element", id: "P1" } });
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "centroid", ids: ["C1", "F2"] } })).toMatch(/F1 -> P1 -> F2 -> F1|follow something that follows it/);
    expect(element(m.head, "F1")).not.toHaveProperty("anchor");
  });

  it("refuses a locked footing that would have to move", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1" } });
    m.ok({ type: "lock_elements", elementIds: ["F1"], state: "existing", reason: "Built" });
    expect(m.submit(place("C1", 100, 0)).ok).toBe(false);
    expect(pos(m, "C1")).toEqual({ x: 0, y: 0 });
  });
});

describe("supports are semantic only", () => {
  it("records and reads both ways, references imported-style elements and linked keys without reclassifying, and moves nothing", () => {
    const m = frame();
    // An imported column: native, stamped as copied from a linked model, and left in whatever class recognition gave it.
    m.ok({ type: "create_element", kind: "column", elementId: "PEMB-1", levelId: "L1", placement: { kind: "point", position: { x: 12000, y: 0 } } });
    m.ok({ type: "set_element_linked_copy", stamps: [{ elementId: "PEMB-1", stamp: { linkId: "pemb", globalId: "2Nq0yYzTz0$8Q3", version: "v1", fingerprint: "abc123" } }] });
    const classBefore = (element(m.head, "PEMB-1") as { classId?: string }).classId;
    m.ok({ type: "set_element_supports", elementId: "F1", supports: ["C1", "PEMB-1", "linked:arch:2Nq0yYzTz0$9ZZ"] });
    expect(supportedBy(m.head.elements, "F1" as never)).toEqual({ supports: ["C1", "PEMB-1", "linked:arch:2Nq0yYzTz0$9ZZ"], unresolved: [] });
    expect(foundationsOf(m.head.elements, "PEMB-1" as never)).toEqual(["F1"]);
    expect(foundationsOf(m.head.elements, "C2" as never)).toEqual([]);
    expect((element(m.head, "PEMB-1") as { classId?: string }).classId).toBe(classBefore);
    // Anchor to the imported column too, by its id.
    m.ok({ type: "set_element_anchor", elementId: "F2", anchor: { kind: "element", id: "PEMB-1" } });
    expect(footingPos(m, "F2").flat).toEqual({ x: 12000, y: 0 });
    // Deleting a supported column leaves the record (the reference is reported unresolved), and moves nothing.
    m.ok({ type: "delete_elements", ids: ["C1"], policy: "refuse" });
    expect(supportedBy(m.head.elements, "F1" as never)).toEqual({ supports: ["PEMB-1", "linked:arch:2Nq0yYzTz0$9ZZ"], unresolved: ["C1"] });
    expect(footingPos(m, "F1").flat).toEqual({ x: 0, y: 0 });
  });

  it("refuses a missing support, a self support, a repeat, and a non-component", () => {
    const m = frame();
    expect(m.refused({ type: "set_element_supports", elementId: "F1", supports: ["nope"] })).toMatch(/nope isn't an element/);
    expect(m.refused({ type: "set_element_supports", elementId: "F1", supports: ["F1"] })).toMatch(/can't support itself/);
    expect(m.refused({ type: "set_element_supports", elementId: "F1", supports: ["C1", "C1"] })).toMatch(/names? once|named once/);
    expect(m.refused({ type: "set_element_supports", elementId: "C1", supports: [] })).toMatch(/column; supports are for components/);
  });
});

describe("storage", () => {
  it("round-trips through JSON and the element reader, and clearing removes the fields", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "centroid", ids: ["C1", "C2"], dx: 10 } });
    m.ok({ type: "set_element_supports", elementId: "F1", supports: ["C1", "C2"] });
    const saved = JSON.parse(JSON.stringify(element(m.head, "F1")));
    expect(readCoreElement(saved)).toEqual({ ok: true, element: saved });
    expect(saved).toMatchObject({ anchor: { kind: "centroid", ids: ["C1", "C2"], dx: 10 }, supports: ["C1", "C2"] });
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: null });
    m.ok({ type: "set_element_supports", elementId: "F1", supports: [] });
    expect(element(m.head, "F1")).not.toHaveProperty("anchor");
    expect(element(m.head, "F1")).not.toHaveProperty("supports");
  });

  it("leaves a model with no anchors exactly as it was: unrelated edits write no footing", () => {
    const m = frame();
    const f1 = element(m.head, "F1");
    const f2 = element(m.head, "F2");
    const cs = m.ok(place("C1", 777, 0));
    expect(element(m.head, "F1")).toBe(f1);
    expect(element(m.head, "F2")).toBe(f2);
    expect(cs.elements.map((e: BimElement) => e.id)).toEqual(["C1"]);
  });

  it("is refused by a peer that doesn't store element core fields", () => {
    const m = frame();
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1" } }, (f) => f !== "elements:core")).toMatch(/older version/);
  });
});
