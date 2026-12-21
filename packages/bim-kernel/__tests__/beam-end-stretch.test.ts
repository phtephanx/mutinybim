/**
 * @jest-environment node
 *
 * Dragging a straight beam's end in the plan sends set_element_placement with
 * the beam's own line placement and that one end changed. The other end, the
 * section, material, rotation, elevations and values stay; the flat start and
 * end agree with the placement; a zero-length beam is refused; one Undo puts
 * it back; length and quantities follow; the result survives a save.
 */
import { canonicalJson, measureElement, withMovedLineEnd, type BimElement, type Beam } from "../src";
import { element, twoLevels, type Log } from "./a13a-fixtures";

const beamOf = (m: Log, id = "b1"): Beam => {
  const el: BimElement = element(m.head, id);
  if (el.kind !== "beam") throw new Error(`${id} is a ${el.kind}`);
  return el;
};
const line = (m: Log, id = "b1") => {
  const p = beamOf(m, id).placement;
  if (!p || p.kind !== "line") throw new Error("not a line");
  return p;
};
/** The beam's content, without the revision counter an edit and its undo both bump. */
const content = (m: Log): string => canonicalJson({ ...beamOf(m), version: 0 });
const lengthOf = (m: Log): number => Number(measureElement(m.head.elements, beamOf(m))?.values["qto.length"]);

/** What the grip sends: the beam's placement with one end replaced. */
function stretch(m: Log, end: "start" | "end", to: { x: number; y: number }) {
  return { type: "set_element_placement", elementId: "b1", placement: { ...line(m), [end]: to } };
}

function frame(): Log {
  const m = twoLevels("beam-end");
  m.ok({ type: "create_element", elementId: "b1", kind: "beam", levelId: "L2", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { widthMm: 203, depthMm: 457 }, values: { mark: "B1", "struct.section": "W18X35" } });
  // A sloped, rolled beam: the stretch must keep both offsets and the roll.
  m.ok({ type: "set_element_placement", elementId: "b1", placement: { kind: "line", levelId: "L2", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, startOffsetMm: -100, endOffsetMm: -250, lateral: "center", vertical: "top", rollDeg: 15 } });
  return m;
}

describe("stretching one end of a beam", () => {
  it("makes a precise plan edit and rejects invalid, unchanged or collapsed endpoints before submission", () => {
    const source = line(frame());
    expect(withMovedLineEnd(source, "end", { x: 7123.456, y: 600 })).toEqual({ ...source, end: { x: 7123.456, y: 600 } });
    expect(withMovedLineEnd(source, "end", { x: NaN, y: 0 })).toMatch(/finite/);
    expect(withMovedLineEnd(source, "start", { x: 6000.0001, y: 0 })).toMatch(/no length/);
    expect(withMovedLineEnd(source, "end", source.end)).toMatch(/where it was/);
  });

  it("the start moves; the end stays; elevations, roll, size and values are kept", () => {
    const m = frame();
    const before = beamOf(m);
    m.ok(stretch(m, "start", { x: -1500, y: 0 }));
    const b = beamOf(m);
    expect(line(m).start).toEqual({ x: -1500, y: 0 });
    expect(line(m).end).toEqual({ x: 6000, y: 0 });
    expect([b.start, b.end]).toEqual([{ x: -1500, y: 0 }, { x: 6000, y: 0 }]);
    expect([line(m).startOffsetMm, line(m).endOffsetMm, line(m).rollDeg, line(m).levelId]).toEqual([-100, -250, 15, "L2"]);
    expect([b.widthMm, b.depthMm, b.sectionName, b.values]).toEqual([before.widthMm, before.depthMm, before.sectionName, before.values]);
    expect(b.id).toBe(before.id);
  });

  it("the end moves; the start stays; shortening works too", () => {
    const m = frame();
    m.ok(stretch(m, "end", { x: 4000, y: 0 }));
    expect(line(m).start).toEqual({ x: 0, y: 0 });
    expect(line(m).end).toEqual({ x: 4000, y: 0 });
    // The member's own length follows its slope (150 mm over 4 m).
    expect(lengthOf(m)).toBeCloseTo(Math.hypot(4, 0.15), 3);
  });

  it("an end can leave the beam's line; the other end is still fixed", () => {
    const m = frame();
    m.ok(stretch(m, "end", { x: 6000, y: 3000 }));
    expect(line(m).start).toEqual({ x: 0, y: 0 });
    expect(beamOf(m).end).toEqual({ x: 6000, y: 3000 });
  });

  it("length and quantity follow the new line", () => {
    const m = frame();
    const before = lengthOf(m);
    m.ok(stretch(m, "end", { x: 9000, y: 0 }));
    expect(lengthOf(m)).toBeGreaterThan(before);
    expect(lengthOf(m)).toBeCloseTo(Math.hypot(9, 0.15), 3);
  });

  it("a zero-length beam is refused and nothing changes", () => {
    const m = frame();
    const rev = m.head.revision;
    const message = m.refused(stretch(m, "end", { x: 0, y: 0 }));
    expect(message).toMatch(/same point/);
    expect(m.head.revision).toBe(rev);
    expect(line(m).end).toEqual({ x: 6000, y: 0 });
  });

  it("one Undo puts the beam back exactly; sending the stretch again (Redo) gives the same beam", () => {
    const m = frame();
    const before = content(m);
    const cs = m.ok(stretch(m, "start", { x: -1000, y: 500 }));
    const after = content(m);
    expect(after).not.toBe(before);
    m.ok({ type: "undo", revision: cs.revision });
    expect(content(m)).toBe(before);
    m.ok(stretch(m, "start", { x: -1000, y: 500 }));
    expect(content(m)).toBe(after);
  });

  it("the stretched beam survives a save and reopen", () => {
    const m = frame();
    m.ok(stretch(m, "end", { x: 7200, y: 0 }));
    const reopened = JSON.parse(canonicalJson(m.head.elements)) as Record<string, BimElement>;
    const b = reopened["b1"] as Beam;
    expect([b.start, b.end]).toEqual([{ x: 0, y: 0 }, { x: 7200, y: 0 }]);
    expect(b.placement).toEqual(line(m));
  });

  it("a column beside it is not touched and no connection is made", () => {
    const m = frame();
    m.ok({ type: "create_element", elementId: "c1", kind: "column", levelId: "L2", placement: { kind: "point", position: { x: 7200, y: 0 } }, size: { widthMm: 400, depthMm: 400, heightMm: 3000 } });
    const column = canonicalJson(element(m.head, "c1"));
    const connections = m.head.connections.length;
    m.ok(stretch(m, "end", { x: 7200, y: 0 }));
    expect(canonicalJson(element(m.head, "c1"))).toBe(column);
    expect(m.head.connections.length).toBe(connections);
  });
});
