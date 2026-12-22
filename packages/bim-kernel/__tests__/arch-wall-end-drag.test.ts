/**
 * @jest-environment node
 *
 * Architecture follow-ups: drag one end of a wall. In a closed rectangle,
 * dragging the end of the bottom wall carries the corner at that end (the
 * right wall's start goes with it), while the bottom wall's other end and the
 * left wall stay exactly where they were. A wall teed into the dragged wall's
 * face stays on it. Doors keep their place in plan; one that would fall off
 * the shortened wall is refused in words. One Undo puts everything back.
 *
 * Fails on the previous code: there was no single-end move, and the joined
 * carry only knew a rigid move, which drags both ends' corners.
 */
import { joinedEndFollowers, WALL_RECESS_PARAMS, type BimElement, type Vec2 } from "../src";
import { straightPiece } from "./fixtures/j9-pieces";
import { element, twoLevels } from "./a13a-fixtures";

const ROOM: Vec2[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 4000 },
  { x: 0, y: 4000 },
];

const ends = (el: BimElement): [Vec2, Vec2] => {
  if (el.kind !== "wall") throw new Error(`${el.id} is not a wall`);
  return [el.start, el.end];
};

function room() {
  const m = twoLevels("arch-end-drag");
  m.ok({ type: "create_elements", idPrefix: "w", kind: "wall", levelId: "L1", points: ROOM, closed: true, size: { thicknessMm: 200 } });
  return m;
}

describe("arch drag one wall end", () => {
  it("dragging the bottom wall's end carries only the corner at that end", () => {
    const m = room();
    const before = Object.fromEntries(["w-1", "w-2", "w-3", "w-4"].map((id) => [id, ends(element(m.head, id))]));
    expect(joinedEndFollowers(m.head.elements, "w-1", "end")).toEqual(["w-2"]);
    m.ok({ type: "move_line_end", elementId: "w-1", end: "end", to: { x: 7000, y: 0 } });
    expect(ends(element(m.head, "w-1"))).toEqual([{ x: 0, y: 0 }, { x: 7000, y: 0 }]);
    // The right wall's start followed the corner; its top end stayed.
    expect(ends(element(m.head, "w-2"))).toEqual([{ x: 7000, y: 0 }, before["w-2"]?.[1]]);
    // The far corner and the walls there did not move.
    expect(ends(element(m.head, "w-4"))).toEqual(before["w-4"]);
    expect(ends(element(m.head, "w-3"))).toEqual(before["w-3"]);
  });

  it("the rigid move still carries both corners (unchanged behaviour)", () => {
    const m = room();
    m.ok({ type: "move_wall", wallId: "w-1", delta: { x: 0, y: -500 } });
    expect(ends(element(m.head, "w-2"))[0]).toEqual({ x: 6000, y: -500 });
    expect(ends(element(m.head, "w-4"))[1]).toEqual({ x: 0, y: -500 });
  });

  it("a wall teed into the dragged wall's face stays on it as it turns", () => {
    const m = room();
    m.ok({ type: "create_element", elementId: "tee", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 3000, y: 100 }, end: { x: 3000, y: 2000 } }, size: { thicknessMm: 200 } });
    expect(joinedEndFollowers(m.head.elements, "w-1", "end")).toContain("tee");
    m.ok({ type: "move_line_end", elementId: "w-1", end: "end", to: { x: 6000, y: 600 } });
    const [start] = ends(element(m.head, "tee"));
    // On the turned wall's top face: the face line rises 1 mm per 10 mm from (0, 100).
    expect(start.x).toBe(3000);
    expect(start.y).toBeGreaterThan(100);
    expect(ends(element(m.head, "tee"))[1]).toEqual({ x: 3000, y: 2000 });
  });

  it("doors keep their place in plan; one that would no longer fit is refused; one Undo puts it all back", () => {
    const m = room();
    m.ok({ type: "create_hosted", elementId: "d", kind: "opening", openingType: "door", mark: "D1", hostId: "w-1", s: 4000, side: 1, size: { widthMm: 900 } });
    const keep = Object.keys(m.head.elements).sort();
    const cs = m.ok({ type: "move_line_end", elementId: "w-1", end: "start", to: { x: -1000, y: 0 } });
    const d = element(m.head, "d");
    expect(d.kind === "opening" ? [d.offset, d.position] : null).toEqual([5000, { x: 4000, y: 0 }]);
    expect(m.refused({ type: "move_line_end", elementId: "w-1", end: "end", to: { x: 4200, y: 0 } })).toMatch(/door D1 would no longer fit/);
    m.ok({ type: "undo", revision: cs.revision });
    expect(Object.keys(m.head.elements).sort()).toEqual(keep);
    expect(ends(element(m.head, "w-1"))).toEqual([{ x: 0, y: 0 }, { x: 6000, y: 0 }]);
    expect(ends(element(m.head, "w-4"))[1]).toEqual({ x: 0, y: 0 });
  });

  it("refuses a too-short wall, a no-op, and a kind with no line, in plain words", () => {
    const m = room();
    expect(m.refused({ type: "move_line_end", elementId: "w-1", end: "end", to: { x: 50, y: 0 } })).toMatch(/shorter than 0'-3 15\/16"/);
    expect(m.refused({ type: "move_line_end", elementId: "w-1", end: "end", to: { x: 6000, y: 0 } })).toMatch(/already there/);
    expect(m.refused({ type: "move_line_end", elementId: "L1", end: "end", to: { x: 1, y: 1 } })).toMatch(/isn't drawn on a line/);
  });

  it("disjoin leaves the corner open", () => {
    const m = room();
    m.ok({ type: "move_line_end", elementId: "w-1", end: "end", to: { x: 7000, y: 0 }, disjoin: true });
    expect(ends(element(m.head, "w-2"))[0]).toEqual({ x: 6000, y: 0 });
  });
});

describe("face-mounted parts on a resized wall", () => {
  function mounted(elementId = "w-1", m = room()) {
    m.ok({
      type: "place_part", partId: "mounted", typeId: "indicator", levelId: "L1",
      position: { x: 0, y: 0 }, mark: "S1", offsetMm: 1200,
      host: { kind: "wall_face", elementId, stationMm: 1200, side: -1, faceOffsetMm: 15 },
      partType: {
        familyName: "Indicator", typeName: "Flush", category: "generic", hosting: "wall_face",
        typeParams: [...WALL_RECESS_PARAMS], typeValues: { wall_recess_width: 80, wall_recess_height: 100, wall_recess_depth: 40 },
        instanceParams: [], connectors: [], geometry: [{ kind: "box", center: [0, -20, 0], size: [80, 40, 100] }],
        symbol: [{ kind: "rect", center: [0, 0], size: [80, 40], pen: "medium" }], tagFields: ["mark"], source: { kind: "script" },
      },
    });
    return m;
  }

  it.each([200, -500])("keeps the mount in plan when the start moves to %i mm, including undo", x => {
    const m = mounted();
    const before = element(m.head, "mounted");
    const cs = m.ok({ type: "move_line_end", elementId: "w-1", end: "start", to: { x, y: 0 }, disjoin: true });
    expect(element(m.head, "mounted")).toMatchObject({
      position: { x: 1200, y: -115 }, offsetMm: 1200,
      host: { kind: "wall_face", elementId: "w-1", stationMm: 1200 - x, side: -1, faceOffsetMm: 15 },
    });
    m.ok({ type: "undo", revision: cs.revision });
    expect(element(m.head, "mounted")).toMatchObject({ position: { x: 1200, y: -115 }, host: before.kind === "part" && before.host });
  });

  it.each(["start", "end"] as const)("rejects flipping a wall past its fixed %s with a mounted part", fixed => {
    const m = mounted();
    const before = m.head;
    expect(m.refused({ type: "move_line_end", elementId: "w-1", end: fixed === "start" ? "end" : "start",
      to: { x: fixed === "start" ? -2000 : 8000, y: 0 }, disjoin: true })).toMatch(/S1 would no longer fit/);
    expect(m.head).toBe(before);
  });

  it.each(["move_wall", "move_line_end"] as const)("keeps a mount on the shortened neighbour during %s and undo", type => {
    const m = mounted("w-2");
    const before = element(m.head, "mounted");
    const cs = m.ok(type === "move_wall"
      ? { type, wallId: "w-1", delta: { x: 0, y: 500 } }
      : { type, elementId: "w-1", end: "end", to: { x: 6000, y: 500 } });
    expect(ends(element(m.head, "w-2"))[0]).toEqual({ x: 6000, y: 500 });
    expect(element(m.head, "mounted")).toMatchObject({ position: { x: 6115, y: 1200 }, host: { stationMm: 700 } });
    m.ok({ type: "undo", revision: cs.revision });
    expect(element(m.head, "mounted")).toMatchObject({ position: { x: 6115, y: 1200 }, host: before.kind === "part" && before.host });
  });

  it("applies a selected mount's translation only once when the neighbour follows", () => {
    const m = mounted("w-2");
    m.ok({ type: "move_elements", ids: ["w-1", "mounted"], delta: { x: 0, y: 500 } });
    expect(ends(element(m.head, "w-2"))[0]).toEqual({ x: 6000, y: 500 });
    expect(element(m.head, "mounted")).toMatchObject({ position: { x: 6115, y: 1700 }, host: { stationMm: 1200 } });
  });

  it("checks the recess edges on a reversed wall", () => {
    const m = mounted("w-3");
    m.ok({ type: "move_line_end", elementId: "w-3", end: "start", to: { x: 4840, y: 4000 }, disjoin: true });
    m.ok({ type: "move_line_end", elementId: "w-3", end: "end", to: { x: 4700, y: 4000 }, disjoin: true });
    expect(element(m.head, "mounted")).toMatchObject({ position: { x: 4800, y: 4115 }, host: { stationMm: 40 } });
  });

  it("keeps a diagonal mount at its original station in world coordinates after rounding the end", () => {
    const m = twoLevels("arch-diagonal");
    m.ok({ type: "create_element", elementId: "diagonal", kind: "wall", levelId: "L1",
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 5000, y: 3000 } }, size: { thicknessMm: 200 } });
    mounted("diagonal", m);
    const before = element(m.head, "mounted");
    const scale = 100 / Math.hypot(5, 3);
    m.ok({ type: "move_line_end", elementId: "diagonal", end: "start", to: { x: 5 * scale, y: 3 * scale } });
    const after = element(m.head, "mounted");
    if (before.kind !== "part" || after.kind !== "part" || after.host?.kind !== "wall_face") throw Error("Missing mount");
    expect(after.host.stationMm).toBeCloseTo(1100, 2);
    expect(after.position.x).toBeCloseTo(before.position.x, 2);
    expect(after.position.y).toBeCloseTo(before.position.y, 2);
  });

  it("preserves a connection on the other face without moving the adjoining part", () => {
    const m = room();
    for (const [id, x] of [["left", 2000], ["right", 2300]] as const) {
      m.ok({
        type: "place_part", partId: id, typeId: id + "-type", partType: straightPiece(id),
        levelId: "L1", position: { x, y: 100 }, offsetMm: 1000,
        ...(id === "left" ? { host: { kind: "wall_face", elementId: "w-1", stationMm: x, side: 1 } } : {}),
      });
    }
    m.ok({ type: "join_parts", a: { elementId: "left", port: "b" }, b: { elementId: "right", port: "a" } });
    const right = element(m.head, "right");
    m.ok({ type: "move_line_end", elementId: "w-1", end: "start", to: { x: 125, y: 0 } });
    expect(element(m.head, "left")).toMatchObject({
      position: { x: 2000, y: 100 }, host: { stationMm: 1875, side: 1 },
      links: { b: { elementId: "right", port: "a" } },
    });
    expect(element(m.head, "right")).toEqual(right);
  });

  it("refuses a trim through the pocket from either end, but a rigid move carries the mount", () => {
    const m = mounted();
    for (const end of ["start", "end"] as const) {
      expect(m.refused({ type: "move_line_end", elementId: "w-1", end, to: { x: end === "start" ? 1170 : 1230, y: 0 } })).toMatch(/S1 would no longer fit/);
    }
    m.ok({ type: "move_wall", wallId: "w-1", delta: { x: 0, y: 500 } });
    expect(element(m.head, "mounted")).toMatchObject({ position: { x: 1200, y: 385 }, host: { stationMm: 1200 } });
  });
});
