/**
 * @jest-environment node
 *
 * A door or window is its own size; the hole it cuts in its wall can reach past it on each side (a frame, a fitting
 * gap), by its values `opening.cut_start_mm`, `cut_end_mm`, `cut_below_mm` and `cut_above_mm`. Absent, the hole is
 * the opening's own size, exactly as before. The hole must hold the opening (each reach is 0 or more), stay inside
 * its wall and clear of the other holes in it, and it follows the opening when the opening is resized, undone and
 * redone.
 *
 * Fails before this change: the hole was always the opening's own width and height, and the values were ignored.
 */
import { canonicalJson, hostVoidsOf, OPENING_CUT_KEYS, OPENING_VOID_ROW, openingCutOf, type ModelState } from "../src";
import { element, twoLevels, type Log } from "./a13a-fixtures";

const CUT = OPENING_CUT_KEYS;

function wall(length = 6000): Log {
  const m = twoLevels("opening-hole-past-door");
  m.ok({
    type: "create_element", elementId: "w", kind: "wall", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: length, y: 0 } },
    size: { thicknessMm: 200, heightMm: 2800 },
  });
  return m;
}

function door(id: string, s: number, values?: Record<string, unknown>, widthMm = 930) {
  return { type: "create_hosted", elementId: id, kind: "opening", openingType: "door", hostId: "w", s, side: 1, mark: id, size: { widthMm, heightMm: 2100 }, ...(values ? { values } : {}) };
}

/** The hole an opening cuts: [from, to] along the wall and [bottom, top] above its base. */
function hole(m: ModelState, id: string): number[] {
  const p = hostVoidsOf(m.elements, "w").find((v) => v.elementId === id)?.profile;
  if (!p) throw new Error(`${id} cuts no hole`);
  const xs = p.map((q) => q.x), ys = p.map((q) => q.y);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

/** The door's size, type and values, without its edit count. */
function shape(m: ModelState) {
  const d = element(m, "d");
  return d.kind === "opening" ? { width: d.width, height: d.height, offset: d.offset, typeId: d.typeId, values: d.values } : null;
}

describe("the hole a door or window cuts can reach past it", () => {
  it("absent, the hole is the door's own size, the same profile as before", () => {
    const m = wall();
    m.ok(door("d", 2000));
    const d = element(m.head, "d");
    expect(d.kind === "opening" && d.values?.[CUT.start]).toBeUndefined();
    expect(hostVoidsOf(m.head.elements, "w").find((v) => v.elementId === "d")?.profile).toEqual([
      { x: 1535, y: 0 }, { x: 2465, y: 0 }, { x: 2465, y: 2100 }, { x: 1535, y: 2100 },
    ]);
    expect(d.kind === "opening" && openingCutOf(d)).toEqual({ start: 0, end: 0, below: 0, above: 0 });
  });

  it("a leaf smaller than its hole: the hole reaches past it on each side, off-centre when the reaches differ", () => {
    const m = wall();
    m.ok(door("d", 2000, { [CUT.start]: 40, [CUT.end]: 75, [CUT.above]: 90 }));
    const d = element(m.head, "d");
    // The door keeps its own size; only the hole is larger.
    expect(d.kind === "opening" ? [d.width, d.height, d.offset] : null).toEqual([930, 2100, 2000]);
    expect(hole(m.head, "d")).toEqual([1495, 2540, 0, 2190]);
  });

  it("a reach below a window lowers the hole's bottom and leaves the window where it is", () => {
    const m = wall();
    m.ok({ ...door("win", 3000), openingType: "window", size: { widthMm: 930, heightMm: 1200 }, values: { "opening.sill_mm": 900, [CUT.below]: 30 } });
    expect(hole(m.head, "win")).toEqual([2535, 3465, 870, 2100]);
  });

  it("refuses a reach that isn't a length of 0 or more, and a hole that would run past the wall's end or base", () => {
    const m = wall();
    const before = m.head;
    expect(m.refused(door("d", 2000, { [CUT.start]: -10 }))).toMatch(/opening\.cut_start_mm is how far the hole around the door reaches past it toward the wall's start: a length in mm, 0 or more/);
    expect(m.refused(door("d", 2000, { [CUT.end]: "wide" }))).toMatch(/a length in mm, 0 or more/);
    expect(m.refused(door("d", 500, { [CUT.start]: 60 }))).toMatch(/The hole around the door would run past the end of its wall/);
    expect(m.refused(door("d", 2000, { [CUT.below]: 10 }))).toMatch(/The hole around the door would reach below the bottom of its wall/);
    expect(m.head).toBe(before);
  });

  it("holes may not overlap: one door's hole reaching into its neighbour's is refused, on create and on a values edit", () => {
    const m = wall();
    m.ok(door("a", 1000));
    // a ends at 1465; b starts at 1540 without a reach, at 1440 with a 100 mm one.
    expect(m.refused(door("b", 2005, { [CUT.start]: 100 }))).toMatch(/would overlap door a in this wall/);
    m.ok(door("b", 2005));
    const before = m.head;
    expect(m.refused({ type: "set_element_values", elementIds: ["b"], values: { [CUT.start]: 100 } })).toMatch(/would overlap door a in this wall/);
    expect(m.refused({ type: "set_element_values", elementIds: ["b"], values: { [CUT.start]: -1 } })).toMatch(/0 or more/);
    expect(m.head).toBe(before);
  });

  it("a reach on a round opening cuts nothing, so it doesn't keep a door clear of it", () => {
    const m = wall();
    m.ok({ type: "create_hosted", elementId: "o", kind: "opening", openingType: "opening", hostId: "w", s: 3000, side: 1, size: { widthMm: 400, heightMm: 400 }, values: { "opening.shape": "round", "opening.sill_mm": 1000, [CUT.start]: 300 } });
    // The bore starts at 2800; the door ends at 2780, inside the reach the round opening ignores.
    m.ok(door("d", 2315));
    expect(hole(m.head, "d")).toEqual([1850, 2780, 0, 2100]);
  });

  it.each(["instance", "type"])("ignores dormant reaches on a round %s until a rectangular cut would activate them", (source) => {
    const m = wall();
    const round = { "opening.shape": "round" };
    if (source === "type") m.ok({ type: "create_element_type", typeId: "t", forKinds: ["opening"], name: "Bore", values: round });
    m.ok({
      type: "create_hosted", elementId: "o", kind: "opening", openingType: "opening", hostId: "w", s: 3000, side: 1,
      ...(source === "type" ? { typeId: "t" } : {}),
      size: { widthMm: 400, heightMm: 400 }, values: { ...(source === "instance" ? round : {}), [CUT.start]: 300 },
    });
    m.ok({ type: "move_elements", ids: ["o"], delta: { x: -3000, y: 0 } });
    // The physical round profile carries a 0.001 mm tessellation allowance.
    const [start, end] = hole(m.head, "o");
    expect(start).toBeCloseTo(50, 2);
    expect(end).toBeCloseTo(450, 2);
    const clearShape = { type: "set_element_values", elementIds: [source === "instance" ? "o" : "t"], values: { "opening.shape": null } };
    expect(m.refused(clearShape)).toMatch(/run past the end/);
    m.ok({ type: "move_elements", ids: ["o"], delta: { x: 300, y: 0 } });
    m.ok(clearShape);
    expect(hole(m.head, "o").slice(0, 2)).toEqual([50, 750]);
  });

  it("dragging the wall's end refuses to leave a hole running past it, though the door alone would fit", () => {
    const m = wall();
    m.ok(door("d", 5000, { [CUT.end]: 200 }));
    // The door ends at 5465 and its hole at 5665.
    expect(m.refused({ type: "move_line_end", elementId: "w", end: "end", to: { x: 5600, y: 0 } })).toMatch(/hole around door d would run past the end/);
    m.ok({ type: "move_line_end", elementId: "w", end: "end", to: { x: 5700, y: 0 } });
  });

  it("a sill edit moves the hole too: one that puts the hole below the wall's base is refused, the lowest that fits works", () => {
    const m = wall();
    m.ok({ type: "create_hosted", elementId: "win", kind: "opening", openingType: "window", hostId: "w", s: 3000, side: 1, mark: "W1", size: { widthMm: 1200, heightMm: 1200 }, values: { "opening.sill_mm": 300, [CUT.below]: 100 } });
    const before = m.head;
    expect(m.refused({ type: "set_element_values", elementIds: ["win"], values: { "opening.sill_mm": 50 } })).toMatch(/hole around the window would reach below the bottom of its wall/);
    expect(m.head).toBe(before);
    m.ok({ type: "set_element_values", elementIds: ["win"], values: { "opening.sill_mm": 100 } });
    expect(hole(m.head, "win")).toEqual([2400, 3600, 0, 1300]);
  });

  it("a sill the opening inherits from its type is checked the same way, on a type edit and on a retype", () => {
    const m = wall();
    m.ok({ type: "create_element_type", typeId: "t300", forKinds: ["opening"], name: "t300", values: { "opening.sill_mm": 300 } });
    m.ok({ type: "create_element_type", typeId: "t50", forKinds: ["opening"], name: "t50", values: { "opening.sill_mm": 50 } });
    m.ok({ type: "create_hosted", elementId: "win", kind: "opening", openingType: "window", hostId: "w", s: 3000, side: 1, mark: "W1", typeId: "t300", size: { widthMm: 1200, heightMm: 1200 }, values: { [CUT.below]: 100 } });
    expect(hole(m.head, "win")).toEqual([2400, 3600, 200, 1500]);
    expect(m.refused({ type: "set_element_values", elementIds: ["t300"], values: { "opening.sill_mm": 50 } })).toMatch(/would reach below the bottom of its wall/);
    expect(m.refused({ type: "set_element_type", elementIds: ["win"], typeId: "t50" })).toMatch(/would reach below the bottom of its wall/);
    m.ok({ type: "set_element_values", elementIds: ["t300"], values: { "opening.sill_mm": 100 } });
    expect(hole(m.head, "win")).toEqual([2400, 3600, 0, 1300]);
  });

  it("a sill edit that brings a hole reaching past its window into another opening's is refused; without a reach, as before", () => {
    const m = wall();
    m.ok({ type: "create_hosted", elementId: "win", kind: "opening", openingType: "window", hostId: "w", s: 3000, side: 1, mark: "W1", size: { widthMm: 600, heightMm: 600 }, values: { "opening.sill_mm": 1800, [CUT.below]: 200 } });
    m.ok({ type: "create_hosted", elementId: "low", kind: "opening", openingType: "window", hostId: "w", s: 3000, side: 1, mark: "W2", size: { widthMm: 600, heightMm: 600 }, values: { "opening.sill_mm": 300 } });
    // W2's head at 900 + 700 = 1600 meets W1's hole, which starts at 1800 - 200 = 1600; 50 higher crosses it.
    expect(m.refused({ type: "set_element_values", elementIds: ["low"], values: { "opening.sill_mm": 1050 } })).toMatch(/would overlap window W1/);
    m.ok({ type: "set_element_values", elementIds: ["low"], values: { "opening.sill_mm": 1000 } });
  });

  it("moves an asymmetric hole to either wall end without clipping it", () => {
    const m = wall(1400);
    m.ok(door("d", 850, { [CUT.start]: 300 }));
    m.ok({ type: "move_elements", ids: ["d"], delta: { x: -1000, y: 0 } });
    expect(hole(m.head, "d")).toEqual([50, 1280, 0, 2100]);
    m.ok({ type: "move_elements", ids: ["d"], delta: { x: 1000, y: 0 } });
    expect(hole(m.head, "d")).toEqual([120, 1350, 0, 2100]);
  });

  it("shares the remaining space equally when both 50 mm margins cannot fit", () => {
    const m = wall(1300);
    m.ok(door("d", 790, { [CUT.start]: 300 }));
    m.ok({ type: "move_elements", ids: ["d"], delta: { x: 1000, y: 0 } });
    expect(hole(m.head, "d")).toEqual([35, 1265, 0, 2100]);
  });

  it("moving a door along its wall keeps its hole inside the wall", () => {
    const m = wall();
    m.ok(door("d", 4000, { [CUT.end]: 300 }));
    m.ok({ type: "move_elements", ids: ["d"], delta: { x: 3000, y: 0 } });
    const d = element(m.head, "d");
    // The hole ends 50 short of the wall's end, as a door without a reach stops 50 short.
    expect(d.kind === "opening" && d.offset).toBe(6000 - 50 - 300 - 465);
    expect(hole(m.head, "d")[1]).toBe(5950);
  });

  it("moving doors together toward the wall's end can't stack their holes; a move that keeps them apart works", () => {
    const m = wall();
    m.ok(door("a", 3000, { [CUT.end]: 200 }));
    m.ok(door("b", 4400, { [CUT.start]: 200 }));
    // Each is clamped to the wall on its own: 3000 mm on, both would stop at the same place.
    const before = m.head;
    expect(m.refused({ type: "move_elements", ids: ["a", "b"], delta: { x: 3000, y: 0 } })).toMatch(/hole around door a would overlap the one around door b/);
    expect(m.head).toBe(before);
    m.ok({ type: "move_elements", ids: ["a", "b"], delta: { x: 500, y: 0 } });
    expect([hole(m.head, "a"), hole(m.head, "b")]).toEqual([[3035, 4165, 0, 2100], [4235, 5365, 0, 2100]]);
  });

  it("moving a door into a neighbour's hole that reaches past it is refused", () => {
    const m = wall();
    m.ok(door("a", 3000));
    m.ok(door("b", 4400, { [CUT.start]: 200 }));
    expect(m.refused({ type: "move_elements", ids: ["a"], delta: { x: 500, y: 0 } })).toMatch(/hole around door a would overlap the one around door b/);
    m.ok({ type: "move_elements", ids: ["a"], delta: { x: 200, y: 0 } });
  });

  it("a hole that ends exactly at the wall's end is taken; 1 mm past it is refused", () => {
    const m = wall();
    // The door ends at 5465; a 535 reach ends at 6000.
    expect(m.refused(door("d", 5000, { [CUT.end]: 536 }))).toMatch(/run past the end of its wall/);
    m.ok(door("d", 5000, { [CUT.end]: 535 }));
    expect(hole(m.head, "d")).toEqual([4535, 6000, 0, 2100]);
  });

  it("clearing a window's own sill so it takes its type's: the type's sill must leave the hole in the wall", () => {
    const m = wall();
    m.ok({ type: "create_element_type", typeId: "t50", forKinds: ["opening"], name: "t50", values: { "opening.sill_mm": 50 } });
    m.ok({ type: "create_hosted", elementId: "win", kind: "opening", openingType: "window", hostId: "w", s: 3000, side: 1, mark: "W1", typeId: "t50", size: { widthMm: 1200, heightMm: 1200 }, values: { "opening.sill_mm": 300, [CUT.below]: 100 } });
    expect(m.refused({ type: "set_element_values", elementIds: ["win"], values: { "opening.sill_mm": null } })).toMatch(/would reach below the bottom of its wall/);
  });

  it("undo and redo of a sill edit bring each hole back", () => {
    const m = wall();
    m.ok({ type: "create_hosted", elementId: "win", kind: "opening", openingType: "window", hostId: "w", s: 3000, side: 1, mark: "W1", size: { widthMm: 1200, heightMm: 1200 }, values: { "opening.sill_mm": 300, [CUT.below]: 100 } });
    const before = hole(m.head, "win");
    const edited = m.ok({ type: "set_element_values", elementIds: ["win"], values: { "opening.sill_mm": 100 } });
    const after = hole(m.head, "win");
    const undone = m.ok({ type: "undo", revision: edited.revision });
    expect(hole(m.head, "win")).toEqual(before);
    m.ok({ type: "undo", revision: undone.revision });
    expect(hole(m.head, "win")).toEqual(after);
  });

  it("set and clear with set_element_values: null takes the hole back to the door's own size", () => {
    const m = wall();
    m.ok(door("d", 2000));
    const own = canonicalJson(hostVoidsOf(m.head.elements, "w"));
    m.ok({ type: "set_element_values", elementIds: ["d"], values: { [CUT.start]: 50, [CUT.end]: 50 } });
    expect(hole(m.head, "d")).toEqual([1485, 2515, 0, 2100]);
    m.ok({ type: "set_element_values", elementIds: ["d"], values: { [CUT.start]: null, [CUT.end]: null } });
    expect(canonicalJson(hostVoidsOf(m.head.elements, "w"))).toBe(own);
  });

  it("resizing the door moves the hole with it, and undo and redo bring each size and hole back", () => {
    const m = wall();
    m.ok({ type: "create_element_type", typeId: "wide", forKinds: ["opening"], name: "Wide door", size: { widthMm: 1200, heightMm: 2400 } });
    m.ok(door("d", 2000, { [CUT.start]: 50, [CUT.end]: 50, [CUT.above]: 90 }));
    const narrow = shape(m.head);
    const resized = m.ok({ type: "set_element_type", elementIds: ["d"], typeId: "wide" });
    const d = element(m.head, "d");
    expect(d.kind === "opening" ? [d.width, d.height] : null).toEqual([1200, 2400]);
    expect(hole(m.head, "d")).toEqual([1350, 2650, 0, 2490]);
    const wide = shape(m.head);
    const undone = m.ok({ type: "undo", revision: resized.revision });
    expect(shape(m.head)).toEqual(narrow);
    expect(hole(m.head, "d")).toEqual([1485, 2515, 0, 2190]);
    m.ok({ type: "undo", revision: undone.revision });
    expect(shape(m.head)).toEqual(wide);
    expect(hole(m.head, "d")).toEqual([1350, 2650, 0, 2490]);
  });

  it("a resize whose hole would cross its neighbour's is refused, though the door alone would fit", () => {
    const m = wall();
    m.ok({ type: "create_element_type", typeId: "wide", forKinds: ["opening"], name: "Wide door", size: { widthMm: 1000, heightMm: 2100 } });
    m.ok(door("a", 1000));
    // b's door at 1000 wide would span 1505–2505, clear of a (to 1465); its 60 mm reach toward the start would not be.
    m.ok(door("b", 2005, { [CUT.start]: 10 }));
    m.ok({ type: "set_element_values", elementIds: ["b"], values: { [CUT.start]: 60 } });
    expect(m.refused({ type: "set_element_type", elementIds: ["b"], typeId: "wide" })).toMatch(/would overlap door a in this wall/);
  });

  it("the void row reads only the instance's values; a reach on its type is not the hole's", () => {
    const m = wall();
    m.ok({ type: "create_element_type", typeId: "framed", forKinds: ["opening"], name: "Framed", values: { [CUT.start]: 50 } });
    m.ok({ ...door("d", 2000), typeId: "framed" });
    const d = element(m.head, "d");
    const host = element(m.head, "w");
    expect(OPENING_VOID_ROW.voidOf(d, host, m.head.elements)?.profile[0]).toEqual({ x: 1535, y: 0 });
  });
});
