/**
 * @jest-environment node
 *
 * A whole beam, column or footing moves with `move_elements` and copies with
 * `copy_elements`: ends move together, section, material, levels, offsets and
 * values stay; a copy gets a new id, no mark, no lock and no relationship to
 * anything left behind; a locked member refuses; one undo and a save keep it.
 */
import { canonicalJson, measureElement, type BimElement } from "../src";
import { element, twoLevels, type Log } from "./a13a-fixtures";

type Rec = BimElement & Record<string, any>;
const rec = (m: Log, id: string): Rec => element(m.head, id) as Rec;
/** The element's content, without the revision counters an edit bumps. */
const content = (m: Log, id: string) => canonicalJson({ ...rec(m, id), version: 0, authoredRev: {} });
const length = (m: Log, id: string) => Number(measureElement(m.head.elements, rec(m, id))?.values["qto.length"]);

function frame(): Log {
  const m = twoLevels("member-move");
  m.ok({ type: "create_element", elementId: "c1", kind: "column", levelId: "L1", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 300, depthMm: 300 }, values: { mark: "C1", "struct.note": "c1", "struct.footing": "f1" } });
  m.ok({ type: "create_element", elementId: "b1", kind: "beam", levelId: "L2", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 800 } }, size: { widthMm: 203, depthMm: 457 }, values: { mark: "B1", "struct.section": "W18X35" } });
  m.ok({ type: "set_element_placement", elementId: "c1", placement: { kind: "point", levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 100, topLevelId: "L2", topOffsetMm: -200, rotationDeg: 30 } });
  m.ok({ type: "set_element_placement", elementId: "b1", placement: { kind: "line", levelId: "L2", start: { x: 0, y: 0 }, end: { x: 6000, y: 800 }, startOffsetMm: -100, endOffsetMm: -250, lateral: "center", vertical: "top", rollDeg: 15 } });
  m.ok({ type: "create_element", elementId: "f1", kind: "component", category: "footing", levelId: "L1", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 1500, depthMm: 1500 } });
  m.ok({ type: "set_element_anchor", elementId: "f1", anchor: { kind: "element", id: "c1" } });
  return m;
}

describe("move_elements on structural members", () => {
  it("moves a beam and a column whole, keeping length, levels, offsets, roll and values", () => {
    const m = frame();
    const before = { beam: rec(m, "b1"), column: rec(m, "c1"), length: length(m, "b1") };
    m.ok({ type: "move_elements", ids: ["b1", "c1"], delta: { x: 1234, y: -500 } });
    const beam = rec(m, "b1");
    expect([beam.start, beam.end]).toEqual([{ x: 1234, y: -500 }, { x: 7234, y: 300 }]);
    expect(beam.placement).toEqual({ ...before.beam.placement, start: beam.start, end: beam.end });
    expect(length(m, "b1")).toBeCloseTo(before.length, 6);
    expect([beam.widthMm, beam.depthMm, beam.sectionName, beam.values]).toEqual([before.beam.widthMm, before.beam.depthMm, before.beam.sectionName, before.beam.values]);
    const column = rec(m, "c1");
    expect(column.position).toEqual({ x: 1234, y: -500 });
    expect(column.placement).toEqual({ ...before.column.placement, position: column.position });
    expect([column.material, column.size, column.values]).toEqual([before.column.material, before.column.size, before.column.values]);
  });

  it("carries a footing anchored to the column, whether or not it was picked", () => {
    const m = frame();
    m.ok({ type: "move_elements", ids: ["c1"], delta: { x: 900, y: 0 } });
    expect([rec(m, "f1").position, rec(m, "f1").anchor]).toEqual([{ x: 900, y: 0 }, { kind: "element", id: "c1" }]);
    m.ok({ type: "move_elements", ids: ["c1", "f1"], delta: { x: 100, y: 0 } });
    expect(rec(m, "f1").position).toEqual({ x: 1000, y: 0 });
  });

  it("moves a line-placed footing's line, not only its anchor point", () => {
    const m = frame();
    m.ok({ type: "create_element", elementId: "strip", kind: "component", category: "footing", levelId: "L1", placement: { kind: "point", position: { x: 0, y: 4000 } }, size: { widthMm: 600, depthMm: 300 } });
    m.ok({ type: "set_element_placement", elementId: "strip", placement: { kind: "line", levelId: "L1", start: { x: 0, y: 4000 }, end: { x: 3000, y: 4000 }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "top", rollDeg: 0 } });
    const at = rec(m, "strip").position;
    m.ok({ type: "move_elements", ids: ["strip"], delta: { x: 0, y: 500 } });
    expect([rec(m, "strip").placement.start, rec(m, "strip").placement.end]).toEqual([{ x: 0, y: 4500 }, { x: 3000, y: 4500 }]);
    expect(rec(m, "strip").position).toEqual({ x: at.x, y: at.y + 500 });
  });

  it("moves and copies a raking column (the member a brace is modelled as today), both ends together", () => {
    const m = frame();
    m.ok({ type: "set_element_placement", elementId: "c1", placement: { kind: "line", levelId: "L1", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 }, startOffsetMm: 0, endOffsetMm: 0, topLevelId: "L2", topOffsetMm: 0, lateral: "center", vertical: "center", rollDeg: 0 } });
    const before = rec(m, "c1").placement;
    m.ok({ type: "move_elements", ids: ["c1"], delta: { x: 100, y: 200 } });
    expect(rec(m, "c1").placement).toEqual({ ...before, start: { x: 100, y: 200 }, end: { x: 3100, y: 200 } });
    m.ok({ type: "copy_elements", ids: ["c1"], newIds: ["c2"], delta: { x: 0, y: 1000 } });
    expect(rec(m, "c2").placement).toEqual({ ...before, start: { x: 100, y: 1200 }, end: { x: 3100, y: 1200 } });
  });

  it("refuses the whole move when a member is locked, and has no height move for members", () => {
    const m = frame();
    const before = content(m, "c1");
    m.ok({ type: "lock_elements", elementIds: ["b1"], state: "issued", reason: "Issued for permit" });
    expect(m.refused({ type: "move_elements", ids: ["c1", "b1"], delta: { x: 10, y: 0 } })).toMatch(/locked as issued work/);
    expect(content(m, "c1")).toBe(before);
    expect(m.refused({ type: "move_elements", ids: ["c1"], delta: { x: 0, y: 0 }, dzMm: 100 })).toMatch(/no height of its own/);
  });

  it("survives a save", () => {
    const m = frame();
    m.ok({ type: "move_elements", ids: ["b1", "c1"], delta: { x: 10, y: 20 } });
    expect(JSON.parse(JSON.stringify(m.head.elements))).toEqual(m.head.elements);
  });
});

describe("copy_elements on structural members", () => {
  const paste = { type: "copy_elements", ids: ["c1", "b1", "f1"], newIds: ["c2", "b2", "f2"], delta: { x: 0, y: 3000 } };

  it("copies geometry and properties under new ids, with no mark and only the relationships copied with it", () => {
    const m = frame();
    const sources = ["c1", "b1", "f1"].map((id) => content(m, id));
    m.ok(paste);
    const column = rec(m, "c2");
    const beam = rec(m, "b2");
    expect(column.position).toEqual({ x: 0, y: 3000 });
    expect(column.placement).toEqual({ ...rec(m, "c1").placement, position: column.position });
    expect(column.values).toEqual({ "struct.note": "c1", "struct.footing": "f2" });
    expect([beam.start, beam.end]).toEqual([{ x: 0, y: 3000 }, { x: 6000, y: 3800 }]);
    expect(beam.placement).toEqual({ ...rec(m, "b1").placement, start: beam.start, end: beam.end });
    expect(length(m, "b2")).toBeCloseTo(length(m, "b1"), 6);
    // The footing anchor follows the copied column.
    expect(beam.values).toEqual({ "struct.section": "W18X35" });
    expect(rec(m, "f2").anchor).toEqual({ kind: "element", id: "c2" });
    expect(["c1", "b1", "f1"].map((id) => content(m, id))).toEqual(sources);
  });

  it("drops a reference and an anchor to what wasn't copied, and the lock", () => {
    const m = frame();
    m.ok({ type: "lock_elements", elementIds: ["b1"], state: "existing", reason: "As built" });
    m.ok({ type: "copy_elements", ids: ["b1", "f1"], newIds: ["b2", "f2"], delta: { x: 0, y: 3000 } });
    expect(rec(m, "b2").values).toEqual({ "struct.section": "W18X35" });
    expect(rec(m, "b2").locked).toBeUndefined();
    expect(rec(m, "f2").anchor).toBeUndefined();
    expect(rec(m, "f2").position).toEqual({ x: 0, y: 3000 });
  });

  it("preserves ordinary text and JSON, remapping only declared references to included elements", () => {
    const m = frame();
    const note = JSON.stringify({ label: "c1", also: "b1" });
    m.ok({ type: "set_element_values", elementIds: ["c1"], values: { "struct.base_note": note } });
    m.ok({ type: "copy_elements", ids: ["c1"], newIds: ["c2"], delta: { x: 0, y: 400 } });
    expect(rec(m, "c2").values).toEqual({ "struct.note": "c1", "struct.base_note": note });
    m.ok({ type: "set_element_values", elementIds: ["f1"], values: { "struct.footing_butts_to": JSON.stringify({ pads: ["pad", "other"], tolMm: 5 }) } });
    for (const id of ["pad", "other"]) m.ok({ type: "copy_elements", ids: ["f1"], newIds: [id], delta: { x: 200, y: 0 } });
    m.ok({ type: "copy_elements", ids: ["f1", "pad"], newIds: ["f2", "new-pad"], delta: { x: 0, y: 600 } });
    expect(rec(m, "f2").values).toEqual({ "struct.footing_butts_to": JSON.stringify({ pads: ["new-pad"], tolMm: 5 }) });
    expect(rec(m, "new-pad").values).toEqual({});
  });

  it("one paste is one changeset, and a taken id refuses the whole paste", () => {
    const m = frame();
    const changeset = m.ok(paste);
    expect(changeset).toBeDefined();
    expect(m.refused({ ...paste, newIds: ["c3", "b2", "f3"] })).toMatch(/already exists/);
    expect(m.head.elements["c3"]).toBeUndefined();
    m.ok({ type: "undo", revision: changeset.revision });
    for (const id of paste.newIds) expect(m.head.elements[id]).toBeUndefined();
  });
});
