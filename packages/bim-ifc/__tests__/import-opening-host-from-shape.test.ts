/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { activeClassRegistry, classSolidsOf, executeCommand, hostVoidsOf, landImport, measuredValue, planGraphicsContext, planGraphicsOf, withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

/**
 * A door or window the file doesn't link to a wall (no IfcRelFillsElement → IfcOpeningElement → IfcRelVoidsElement
 * chain) is put in the one wall it sits inside: on its level, within the wall's body, and lined up with the wall.
 * Before this every such door and window stayed on the linked model as "the file doesn't say which wall it is in".
 * The model cuts the hole in the wall itself, so no opening element is needed. When no wall or more than one wall
 * holds it, it stays linked with the reason. Synthetic STEP only.
 */

beforeAll(() => installFirstPartyAddOns());

const num = (n: number): string => (Number.isInteger(n) ? `${n}.` : String(n));

/** A straight wall from `start` at `angleDeg` from +x, its footprint centred on its axis. */
function wall(f: IfcText, storey: string, name: string, start: readonly [number, number], length: number, thickness: number, height: number, angleDeg = 0, z = 0): number {
  const a = (angleDeg * Math.PI) / 180;
  const shape = f.body([f.extrude(f.rect(length, thickness, [length / 2, 0]), height)]);
  return f.product(storey, "IFCWALL", name, [start[0], start[1], z], shape, ".STANDARD.", { axis: [Math.cos(a), Math.sin(a), 0] });
}

/**
 * A door or window with no link to any wall: a `width` × `depth` body `height` tall whose local x runs at
 * `angleDeg` from +x, centred on `at` (plan) and starting `z` above its storey.
 */
function loose(f: IfcText, storey: string, kind: "door" | "window", mark: string, at: readonly [number, number], z: number, width: number, height: number, angleDeg = 0, depth = 60): number {
  const a = (angleDeg * Math.PI) / 180;
  const shape = f.body([f.extrude(f.rect(width, depth), height)]);
  return f.product(storey, kind === "door" ? "IFCDOOR" : "IFCWINDOW", mark, [at[0], at[1], z], shape, `${num(height)},${num(width)}`, { tag: mark, axis: [Math.cos(a), Math.sin(a), 0] });
}

function plan(text: string, model: ModelState = hostModel()) {
  const opts = { model, referenceId: "ref", sourceKey: "v1", sourceId: "v1", label: "Hosts", disciplines: ["architecture"] };
  const planned = importIfc(text, opts);
  const nameOf = new Map(readIfcSource(text, opts).products.map((p) => [p.sourceId, p.name ?? ""]));
  const byName = new Map<string, BimElement>();
  for (const [sourceId, id] of planned.converted) {
    const r = planned.records.find((x) => x.id === id);
    if (r) byName.set(nameOf.get(sourceId) ?? "", r);
  }
  const landed = landImport(model, planned.records);
  expect(landed.dropped).toEqual([]);
  const linked = planned.report.classes.flatMap((c) => c.linked.map((l) => ({ label: c.label, ...l })));
  return { planned, byName, landed: landed.model, notes: planned.report.notes, linked };
}

function get(byName: ReadonlyMap<string, BimElement>, name: string): BimElement {
  const r = byName.get(name);
  if (!r) throw new Error(`${name} didn't convert`);
  return r;
}

const INFERRED = /^2 doors or windows: the file doesn't say which wall each is in, so it was put in the one wall it sits inside; check them$/;

describe("a door or window the file doesn't link to a wall", () => {
  it("goes in the one wall it sits inside, straight or turned, and the model cuts its hole there", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Straight", [0, 0], 6000, 200, 3000);
    wall(f, "Level 1", "Turned", [0, 4000], 5000, 300, 3000, 30);
    loose(f, "Level 1", "door", "D1", [1500, 0], 0, 900, 2100);
    // 2500 along the turned wall, 40 mm off its axis (inside its 300 mm body).
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    loose(f, "Level 1", "window", "W1", [2500 * c - 40 * s, 4000 + 2500 * s + 40 * c], 900, 1200, 1200, 30);
    const { byName, landed, notes, linked } = plan(f.text());
    const straight = get(byName, "Straight");
    const turned = get(byName, "Turned");
    const door = get(byName, "D1");
    const window = get(byName, "W1");
    expect(door).toMatchObject({ kind: "opening", openingType: "door", hostId: straight.id, offset: 1500, width: 900, height: 2100 });
    expect(window).toMatchObject({ kind: "opening", openingType: "window", hostId: turned.id, offset: 2500, width: 1200, height: 1200 });
    // The hole is the model's own, from the hosted door and window: the file has no opening element to read.
    expect(hostVoidsOf(landed.elements, straight.id).map((v) => v.elementId)).toEqual([door.id]);
    expect(hostVoidsOf(landed.elements, turned.id).map((v) => v.elementId)).toEqual([window.id]);
    expect(notes).toEqual([expect.stringMatching(INFERRED)]);
    expect(linked).toEqual([]);
  });

  it("stays linked when it is inside no wall: standing free, turned across the wall, or on another level", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    f.storey("Level 2", 3000);
    wall(f, "Level 1", "Wall", [0, 0], 6000, 200, 3000);
    loose(f, "Level 1", "door", "Free", [3000, 2000], 0, 900, 2100);
    loose(f, "Level 1", "door", "Across", [1500, 0], 0, 900, 2100, 90);
    loose(f, "Level 2", "window", "Upstairs", [4500, 0], 900, 1200, 1200);
    const { byName, linked } = plan(f.text(), hostModel([{ id: "L1", name: "Level 1", elevationMm: 0 }, { id: "L2", name: "Level 2", elevationMm: 3000 }]));
    expect(byName.has("Free") || byName.has("Across") || byName.has("Upstairs")).toBe(false);
    const reason = "the file doesn't say which wall it is in, and it isn't inside a wall on its level, lined up with it";
    expect(linked).toEqual([{ label: "Doors", reason, count: 2 }, { label: "Windows", reason, count: 1 }]);
  });

  it("stays linked when more than one wall holds it, so which one isn't clear", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Block", [0, 0], 6000, 300, 3000);
    wall(f, "Level 1", "Lining", [0, 50], 6000, 100, 3000);
    loose(f, "Level 1", "door", "D", [2000, 50], 0, 900, 2100);
    const { byName, linked } = plan(f.text());
    expect(byName.has("D")).toBe(false);
    expect(linked).toEqual([{ label: expect.any(String), reason: "the file doesn't say which wall it is in, and it is inside 2 walls, so which one isn't clear", count: 1 }]);
  });

  it("isn't put in a wall it would take the whole length of (a window frame drawn as a wall)", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Frame", [0, 0], 1200, 120, 1200, 0, 900);
    loose(f, "Level 1", "window", "Sub-frame", [600, 0], 900, 1200, 1200);
    const { byName, linked } = plan(f.text());
    expect(byName.has("Frame")).toBe(true);
    expect(byName.has("Sub-frame")).toBe(false);
    expect(linked).toEqual([{ label: "Windows", reason: "the file doesn't say which wall it is in, and it isn't inside a wall on its level, lined up with it", count: 1 }]);
  });

  it("names the wall's own reason when the one wall it sits inside stays on the linked model", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // An L-shaped wall: not one straight piece, so it stays linked.
    const shape = f.body([f.extrude(f.polygon([[0, -100], [6000, -100], [6000, 3000], [5800, 3000], [5800, 100], [0, 100]]), 3000)]);
    f.product("Level 1", "IFCWALL", "Corner", [0, 0, 0], shape, ".STANDARD.");
    loose(f, "Level 1", "door", "D", [2000, 0], 0, 900, 2100);
    const { byName, linked } = plan(f.text());
    expect(byName.has("D")).toBe(false);
    expect(linked).toContainEqual({ label: expect.any(String), reason: "the wall it is in stays on the linked model", count: 1 });
  });

  it("a door the file does link keeps the file's wall, even when it also sits inside another", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const w = f.wall("Level 1", "Linked", [0, 0], 6000, 200, 3000);
    f.door("Level 1", w, [0, 0], 1500, 900, 2100, "D-L");
    loose(f, "Level 1", "window", "W", [4000, 0], 900, 1200, 1200);
    const { byName, notes } = plan(f.text());
    expect(get(byName, "Door")).toMatchObject({ hostId: get(byName, "Linked").id, offset: 1500 });
    expect(get(byName, "W")).toMatchObject({ hostId: get(byName, "Linked").id, offset: 4000 });
    expect(notes).toEqual([expect.stringMatching(/^1 door or window: the file doesn't say which wall it is in, so it was put in the one wall it sits inside; check it$/)]);
  });

  it("finds each door's own wall among 60 parallel walls a metre apart", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    for (let i = 0; i < 60; i++) {
      wall(f, "Level 1", `W${i}`, [0, i * 1000], 6000, 200, 3000);
      loose(f, "Level 1", "door", `D${i}`, [1000 + (i % 4) * 1000, i * 1000], 0, 900, 2100);
    }
    const { byName, linked } = plan(f.text());
    expect(linked).toEqual([]);
    for (let i = 0; i < 60; i++) expect(get(byName, `D${i}`)).toMatchObject({ hostId: get(byName, `W${i}`).id, offset: 1000 + (i % 4) * 1000 });
  });

  it("does not resolve an ambiguous opening differently across a plan-grid boundary", () => {
    const makeCase = (dy: number) => {
      const f = IfcText.start();
      f.storey("Level 1", 0);
      // The door centre is 11 mm beyond A's face (inside the 25 mm fit tolerance),
      // and is inside B. Only the +0 copy crosses the search cell boundary at y=2000.
      wall(f, "Level 1", "A", [0, 1899 + dy], 6000, 200, 3000);
      wall(f, "Level 1", "B", [0, 2050 + dy], 6000, 200, 3000);
      loose(f, "Level 1", "door", "Door", [1500, 2010 + dy], 0, 900, 2100);
      return plan(f.text());
    };
    const sameCell = makeCase(-20);
    const crossesCell = makeCase(0);
    expect(sameCell.linked).toEqual([{ label: "Doors", reason: expect.stringContaining("inside 2 walls"), count: 1 }]);
    expect(sameCell.byName.has("Door")).toBe(false);
    expect(crossesCell.linked).toEqual(sameCell.linked);
    expect(crossesCell.byName.has("Door")).toBe(false);
  });
});

/**
 * Some exporters write a window's sub-frame (Dutch "stelkozijn") as an IfcWindow or IfcDoor of its own: thin pieces
 * standing round a real window, with no size (OverallWidth/OverallHeight unset) and no link to a wall. They are part
 * of that window's frame, not openings: they stay linked, and the reason says so instead of looking for a wall.
 */
describe("a sub-frame written as a door or window of its own", () => {
  /** A size-less door or window piece: `x0..x1` along +x, `y0..y1` across, `z0..z1` up. */
  function piece(f: IfcText, kind: "IFCWINDOW" | "IFCDOOR", name: string, [x0, x1]: readonly [number, number], [y0, y1]: readonly [number, number], [z0, z1]: readonly [number, number]): number {
    const shape = f.body([f.extrude(f.rect(x1 - x0, y1 - y0), z1 - z0)]);
    return f.product("Level 1", kind, name, [(x0 + x1) / 2, (y0 + y1) / 2, z0], shape, "$,$");
  }

  const PART = "it has no size of its own and stands against a door or window that has one, so it is part of that one's frame, not a door or window by itself";

  it("stays linked as part of the frame round the window it stands against, which goes in its wall", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Leaf", [0, 0], 6000, 200, 3000);
    // A window as deep as the wall, and its sub-frame against the wall's face (y 100..130): sides, head and sill.
    loose(f, "Level 1", "window", "W", [3000, 0], 900, 1200, 1200, 0, 200);
    piece(f, "IFCWINDOW", "stelkozijn", [2370, 2400], [100, 130], [870, 2130]);
    piece(f, "IFCWINDOW", "stelkozijn", [3600, 3630], [100, 130], [870, 2130]);
    piece(f, "IFCWINDOW", "stelkozijn", [2400, 3600], [100, 130], [2100, 2130]);
    // A sill piece 40 mm below the window, behind a sill board.
    piece(f, "IFCDOOR", "stelkozijn", [2400, 3600], [100, 130], [830, 860]);
    const { byName, linked } = plan(f.text());
    expect(get(byName, "W")).toMatchObject({ kind: "opening", hostId: get(byName, "Leaf").id, width: 1200 });
    expect(byName.has("stelkozijn")).toBe(false);
    expect(linked).toEqual(expect.arrayContaining([
      { label: "Windows", reason: PART, count: 3 },
      { label: "Doors", reason: PART, count: 1 },
    ]));
  });

  it("isn't put in a wall even when it is inside one: the window it belongs to is the opening", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Leaf", [0, 0], 6000, 200, 3000);
    loose(f, "Level 1", "window", "W", [3000, 0], 900, 1200, 1200);
    piece(f, "IFCWINDOW", "stelkozijn", [2370, 2400], [-30, 30], [870, 2130]);
    const { byName, linked } = plan(f.text());
    expect(byName.has("stelkozijn")).toBe(false);
    expect(linked).toEqual([{ label: "Windows", reason: PART, count: 1 }]);
  });

  it.each([-100, 0])("keeps a touching jamb linked across the 2 m cell boundary (shift %d mm)", (shift) => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Leaf", [0, 0], 6000, 200, 3000);
    // The window ends at 1940 before shifting. Its 50 mm search margin stops short of the jamb centre at 2010.
    loose(f, "Level 1", "window", "W", [1340 + shift, 0], 900, 1200, 1200);
    piece(f, "IFCWINDOW", "Jamb", [1940 + shift, 2080 + shift], [-30, 30], [870, 2130]);
    const { byName, linked } = plan(f.text());
    expect(get(byName, "W")).toMatchObject({ kind: "opening", hostId: get(byName, "Leaf").id, width: 1200 });
    expect(byName.has("Jamb")).toBe(false);
    expect(linked).toEqual([{ label: "Windows", reason: PART, count: 1 }]);
  });

  it("a sub-frame drawn as one piece round the whole window is part of it too, straight or at an angle", () => {
    for (const deg of [0, 45]) {
      const f = IfcText.start();
      f.storey("Level 1", 0);
      const r = (deg * Math.PI) / 180;
      wall(f, "Level 1", "Leaf", [0, 0], 6000, 200, 3000, deg);
      loose(f, "Level 1", "window", "W", [3000 * Math.cos(r), 3000 * Math.sin(r)], 900, 1200, 1200, deg);
      const round = f.body([f.extrude(f.rect(1260, 60), 1260)]);
      f.product("Level 1", "IFCWINDOW", "stelkozijn", [3000 * Math.cos(r), 3000 * Math.sin(r), 870], round, "$,$", { axis: [Math.cos(r), Math.sin(r), 0] });
      const { byName, linked } = plan(f.text());
      expect(get(byName, "W")).toMatchObject({ kind: "opening", width: 1200 });
      expect(byName.has("stelkozijn")).toBe(false);
      expect(linked).toEqual([{ label: "Windows", reason: PART, count: 1 }]);
    }
  });

  it.each([0, 45])("a full-size door with no size given, 40 mm beside a window, still goes in the wall (wall at %d degrees)", (deg) => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const r = (deg * Math.PI) / 180;
    const at = (a: number): [number, number] => [a * Math.cos(r), a * Math.sin(r)];
    wall(f, "Level 1", "Leaf", [0, 0], 6000, 200, 3000, deg);
    loose(f, "Level 1", "window", "W", at(3000), 900, 1200, 1200, deg);
    // The window ends at 3600; the door runs from 3640 to 4590.
    f.product("Level 1", "IFCDOOR", "D", [...at(4115), 0], f.body([f.extrude(f.rect(950, 50), 2100)]), "$,$", { axis: [Math.cos(r), Math.sin(r), 0] });
    const { byName, linked } = plan(f.text());
    expect(linked).toEqual([]);
    const leaf = get(byName, "Leaf");
    expect(get(byName, "W")).toMatchObject({ kind: "opening", hostId: leaf.id });
    expect(get(byName, "D")).toMatchObject({ kind: "opening", openingType: "door", hostId: leaf.id, width: 950, height: 2100 });
  });

  it("a size-less door or window that stands against no other keeps the usual reason", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Leaf", [0, 0], 6000, 200, 3000);
    loose(f, "Level 1", "window", "W", [3000, 0], 900, 1200, 1200);
    // A lift door 2 m from anything.
    piece(f, "IFCDOOR", "liftdeur", [0, 1000], [2000, 2050], [0, 2100]);
    const { linked } = plan(f.text());
    expect(linked).toEqual([{ label: "Doors", reason: "the file doesn't say which wall it is in, and it isn't inside a wall on its level, lined up with it", count: 1 }]);
  });
});

describe("a door or window the file puts in an element that isn't a wall", () => {
  it("says so, instead of saying its wall stays linked", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // A door frame written as a building element proxy, with the door filling an opening in it.
    const frame = f.product("Level 1", "IFCBUILDINGELEMENTPROXY", "kozijn", [0, 0, 0], f.body([f.extrude(f.rect(1100, 114, [550, 0]), 2300)]), "$");
    f.door("Level 1", frame, [0, 0], 550, 930, 2100, "A3");
    // Only the report: the proxy itself comes in as a general element, which this test model can't hold.
    const planned = importIfc(f.text(), { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "v1", label: "Hosts", disciplines: ["architecture"] });
    const linked = planned.report.classes.flatMap((c) => c.linked.map((l) => ({ label: c.label, ...l })));
    expect(linked).toContainEqual({ label: "Doors", reason: "the file puts it in a building element proxy, not a wall", count: 1 });
  });
});

/**
 * A two-leaf (cavity) wall: some exporters (ArchiCAD's Schependomlaan sample) write the outer leaf as pieces round a
 * window and the inner leaf as one wall, and stand the window in the cavity between them, its middle in neither leaf.
 * Such a window, with no link to a wall, stays linked: the model draws a window in the middle of its wall, so it would
 * come in as far off as it stands from the leaf's middle (it did, by 230 mm in the first case here), however far its
 * body reaches into the leaf. The reason names what is known: the one wall on its level that it stands parallel to and
 * within 150 mm of, whose length takes its width and whose height takes its middle, when another leaf (whole or in
 * pieces) stands on its other side; or that there is none, or more than one. Refs #927.
 */
describe("a door or window standing in the cavity of a two-leaf wall", () => {
  const NONE = "the file doesn't say which wall it is in, and it isn't inside a wall on its level, lined up with it";
  const IN_FRONT = "its middle is in front of its wall, not in it, and a door or window here is always drawn in the middle of its wall, so it would come in at the wrong depth";

  /** Inner leaf 214 thick on y = 0; outer leaf 100 thick on y = -230, in pieces round a 1200 × 1200 window at x 2400..3600, z 900..2100. */
  function cavityWall(f: IfcText, opts: { outerWhole?: boolean } = {}): void {
    wall(f, "Level 1", "Inner leaf", [0, 0], 6000, 214, 3000);
    if (opts.outerWhole) {
      wall(f, "Level 1", "Outer leaf", [0, -230], 6000, 100, 3000);
      return;
    }
    wall(f, "Level 1", "Outer left", [0, -230], 2400, 100, 3000);
    wall(f, "Level 1", "Outer right", [3600, -230], 2400, 100, 3000);
    wall(f, "Level 1", "Outer below", [2400, -230], 1200, 100, 900);
    wall(f, "Level 1", "Outer above", [2400, -230], 1200, 100, 900, 0, 2100);
  }

  it("stays linked when it stands 66 mm in front of the inner leaf, and no leaf gets a hole", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    cavityWall(f);
    // 114 deep, its back face 66 mm in front of the inner leaf's face (y -107): y -287..-173, 230 mm from its middle.
    loose(f, "Level 1", "window", "C", [3000, -230], 900, 1200, 1200, 0, 114);
    const { byName, landed, notes, linked } = plan(f.text());
    expect(byName.has("C")).toBe(false);
    for (const name of ["Inner leaf", "Outer left", "Outer right", "Outer below", "Outer above"]) {
      expect(get(byName, name).kind).toBe("wall");
      expect(hostVoidsOf(landed.elements, get(byName, name).id)).toEqual([]);
    }
    expect(notes).toEqual([]);
    expect(linked).toEqual([{ label: "Windows", reason: IN_FRONT, count: 1 }]);
  });

  /** An inner leaf 214 thick and an outer leaf in pieces round a window 1200 wide, whose body runs `near`..`far` from the leaf's middle on `side` of it; the leaf drawn at `deg`. */
  function cavityAt(deg: number, side: 1 | -1, near: number, far: number) {
    const a = (deg * Math.PI) / 180;
    const at = (along: number, across: number): [number, number] => [along * Math.cos(a) - across * Math.sin(a), along * Math.sin(a) + across * Math.cos(a)];
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Inner", at(0, 0), 6000, 214, 3000, deg);
    wall(f, "Level 1", "Outer left", at(0, side * 230), 2400, 100, 3000, deg);
    wall(f, "Level 1", "Outer right", at(3600, side * 230), 2400, 100, 3000, deg);
    loose(f, "Level 1", "window", "W", at(3000, (side * (near + far)) / 2), 900, 1200, 1200, deg, far - near);
    return plan(f.text());
  }

  const EVERY_WAY = [0, 90, 180, 270, 25].flatMap((deg) => ([1, -1] as const).map((side) => [deg, side] as const));

  it.each(EVERY_WAY)("found across a cavity, leaf at %i degrees, side %i: linked, however far the window's body reaches into the leaf", (deg, side) => {
    // In the cavity; reaching 57 mm into the leaf; to its middle; past its middle; and out of its other face.
    for (const [near, far] of [[173, 287], [50, 287], [0, 287], [-20, 300], [-120, 390]] as const) {
      const out = cavityAt(deg, side, near, far);
      expect(out.byName.has("W")).toBe(false);
      expect(hostVoidsOf(out.landed.elements, get(out.byName, "Inner").id)).toEqual([]);
      expect(out.linked).toEqual([{ label: "Windows", reason: IN_FRONT, count: 1 }]);
    }
  });

  it.each(EVERY_WAY)("found inside a wall, leaf at %i degrees, side %i: in it with its middle in its thickness, linked with its middle past the face and its body short of the middle", (deg, side) => {
    // 30 deep, its middle on the leaf's middle line, off it, and on the leaf's face (107 mm).
    for (const near of [-15, 0, 70, 92]) {
      const out = cavityAt(deg, side, near, near + 30);
      expect(get(out.byName, "W")).toMatchObject({ hostId: get(out.byName, "Inner").id, offset: 3000 });
      expect(out.linked).toEqual([]);
    }
    // Its middle 2 mm past the face, though 13 mm of it is in the leaf; touching the face; and 5 mm off it.
    for (const near of [94, 107, 112]) {
      const out = cavityAt(deg, side, near, near + 30);
      expect(out.byName.has("W")).toBe(false);
      expect(hostVoidsOf(out.landed.elements, get(out.byName, "Inner").id)).toEqual([]);
      expect(out.linked).toEqual([{ label: "Windows", reason: IN_FRONT, count: 1 }]);
    }
  });

  it.each(EVERY_WAY)("in a thin wall at %i degrees, side %i, a door whose handle takes its middle out of the wall stays in it", (deg, side) => {
    const a = (deg * Math.PI) / 180;
    // 70 mm wall. Bodies 2 mm past its middle, and short of it by 2 mm; both middles are past its face (35 mm) by up to 25 mm.
    for (const [near, far, hosted] of [[-50, 122, true], [-2, 110, true], [2, 110, false]] as const) {
      const f = IfcText.start();
      f.storey("Level 1", 0);
      wall(f, "Level 1", "Thin", [0, 0], 6000, 70, 3000, deg);
      const c = (side * (near + far)) / 2;
      loose(f, "Level 1", "door", "D", [2000 * Math.cos(a) - c * Math.sin(a), 2000 * Math.sin(a) + c * Math.cos(a)], 0, 900, 2100, deg, far - near);
      const { byName, linked } = plan(f.text());
      if (hosted) expect(get(byName, "D")).toMatchObject({ hostId: get(byName, "Thin").id, offset: 2000 });
      else expect(linked).toEqual([{ label: "Doors", reason: IN_FRONT, count: 1 }]);
      expect(byName.has("D")).toBe(hosted);
    }
  });

  it("a door the file links to its wall keeps that wall and its hole, even standing in front of it", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const w = f.wall("Level 1", "Linked", [0, 0], 6000, 200, 3000);
    f.door("Level 1", w, [0, -180], 1500, 900, 2100, "D");
    const { byName, linked } = plan(f.text());
    expect(get(byName, "Door")).toMatchObject({ hostId: get(byName, "Linked").id, offset: 1500 });
    expect(linked).toEqual([]);
  });

  /** A door or window whose body is only a mesh, no straight solid: a box with one top edge 8 mm in, its top flat. */
  function meshed(f: IfcText, kind: "door" | "window", mark: string, at: readonly [number, number], z: number, width: number, height: number, deg: number, depth: number): number {
    const a = (deg * Math.PI) / 180;
    const x = width / 2;
    const y = depth / 2;
    const corners = [[-x, -y, 0], [x, -y, 0], [x, y, 0], [-x, y, 0], [-x, -y, height], [x, -y, height], [x, y - 8, height], [-x, y, height]];
    const points = f.add("IFCCARTESIANPOINTLIST3D", `(${corners.map((q) => `(${q.map(num).join(",")})`).join(",")})`);
    const faces = [[1, 3, 2], [1, 4, 3], [5, 6, 7], [5, 7, 8], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 4, 8], [3, 8, 7], [4, 1, 5], [4, 5, 8]];
    const mesh = f.add("IFCTRIANGULATEDFACESET", `#${points},$,.T.,(${faces.map((t) => `(${t.join(",")})`).join(",")}),$`);
    return f.product("Level 1", kind === "door" ? "IFCDOOR" : "IFCWINDOW", mark, [at[0], at[1], z], f.body([mesh], "Body", "Tessellation"), `${num(height)},${num(width)}`, { tag: mark, axis: [Math.cos(a), Math.sin(a), 0] });
  }

  /** A 100 thick wall in two pieces drawn from `from` at `deg`, with a gap for a 900 door that reaches its top; the door's middle `off` from the wall's. */
  function piecesAt(deg: number, from: readonly [number, number], off: number, mesh: boolean, width = 900) {
    const a = (deg * Math.PI) / 180;
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const items = [[0, 1500], [2400, 6000]].map(([x0, x1]) => f.extrude(f.rect(x1! - x0!, 100, [(x0! + x1!) / 2, 0]), 2700));
    f.product("Level 1", "IFCWALL", "Pieces", [from[0], from[1], 0], f.body(items), ".STANDARD.", { axis: [Math.cos(a), Math.sin(a), 0] });
    const at: [number, number] = [from[0] + 1950 * Math.cos(a) - off * Math.sin(a), from[1] + 1950 * Math.sin(a) + off * Math.cos(a)];
    if (mesh) meshed(f, "door", "D", at, 0, width, 2700, deg, 40);
    else loose(f, "Level 1", "door", "D", at, 0, width, 2700, deg, 40);
    const { byName, landed } = plan(f.text());
    const wallMade = byName.get("Pieces");
    return { wall: wallMade !== undefined, door: byName.has("D"), holes: wallMade ? hostVoidsOf(landed.elements, wallMade.id).length : 0 };
  }

  const BOTH_IN = { wall: true, door: true, holes: 1 };
  const BOTH_LINKED = { wall: false, door: false, holes: 0 };

  it("a wall in pieces is asked about its door as it will be stored, so a door right on the limit is in both or in neither", () => {
    // The wall's line at y 0.123 is stored at 0.1. The limit is 51 mm from it: 50.99 from the file's line is 51.013 from the stored one.
    expect(piecesAt(0, [0, 0.123], 50.99, false)).toEqual(BOTH_LINKED);
    // On the other side the stored line is nearer.
    expect(piecesAt(0, [0, 0.123], -51.01, false)).toEqual(BOTH_IN);
    for (const y of [0, 0.123, 0.149, 0.151]) for (const side of [1, -1]) for (let d = 50.9; d < 51.1; d += 0.01) {
      const out = piecesAt(0, [0, y], side * d, false);
      expect([BOTH_IN, BOTH_LINKED]).toContainEqual(out);
    }
  });

  it.each([0, 4, 30, 86, 90])("a wall in pieces at %i degrees never closes over the gap of a door that is only a mesh", (deg) => {
    for (const off of [65, 75.3, 90, 110, 170]) for (const side of [1, -1]) expect(piecesAt(deg, [0, 0], side * off, true)).toEqual(BOTH_LINKED);
    // At 30 degrees the 880 mm frame's world box projects to 915 mm, wider than the 900 mm gap.
    expect(piecesAt(deg, [0, 0], 0, true, 880)).toEqual(BOTH_LINKED);
    expect(piecesAt(deg, [0, 0], 20, true)).toEqual(BOTH_IN);
  });

  it.each([0, 4, 30, 86, 90])("uses a mesh window's faces to check its depth at %i degrees", (deg) => {
    // The leaf ends at 107 mm. At 130 mm the frame overlaps the leaf by 7 mm but does not reach its centre.
    for (const [off, hosted] of [[0, true], [107, true], [130, false], [134, false], [230, false]] as const) {
      const a = (deg * Math.PI) / 180;
      const at = (along: number, across: number): [number, number] => [along * Math.cos(a) - across * Math.sin(a), along * Math.sin(a) + across * Math.cos(a)];
      const f = IfcText.start();
      f.storey("Level 1", 0);
      wall(f, "Level 1", "Inner", [0, 0], 6000, 214, 3000, deg);
      // An outer leaf in pieces either side of it, across the cavity.
      wall(f, "Level 1", "Outer left", at(0, 230), 2400, 100, 3000, deg);
      wall(f, "Level 1", "Outer right", at(3600, 230), 2400, 100, 3000, deg);
      meshed(f, "window", "W", at(3000, off), 900, 1200, 1200, deg, 60);
      const { byName, landed, linked } = plan(f.text());
      expect(byName.has("W")).toBe(hosted);
      expect(hostVoidsOf(landed.elements, get(byName, "Inner").id)).toHaveLength(hosted ? 1 : 0);
      expect(linked).toEqual(hosted ? [] : [{ label: "Windows", reason: IN_FRONT, count: 1 }]);
    }
  });

  it.each([0, 30])("a wall in pieces at %i degrees whose gap has only a door standing beside it stays linked with the door, not closed over the gap", (deg) => {
    const a = (deg * Math.PI) / 180;
    for (const [off, hosted] of [[45, true], [70, false]] as const) {
      const f = IfcText.start();
      f.storey("Level 1", 0);
      const items = [[0, 1500], [2400, 6000]].map(([x0, x1]) => f.extrude(f.rect(x1! - x0!, 100, [(x0! + x1!) / 2, 0]), 2700));
      f.product("Level 1", "IFCWALL", "Pieces", [0, 0, 0], f.body(items), ".STANDARD.", { axis: [Math.cos(a), Math.sin(a), 0] });
      loose(f, "Level 1", "door", "D", [1950 * Math.cos(a) - off * Math.sin(a), 1950 * Math.sin(a) + off * Math.cos(a)], 0, 900, 2700, deg, 40);
      const { byName } = plan(f.text());
      expect([byName.has("Pieces"), byName.has("D")]).toEqual([hosted, hosted]);
    }
  });

  it("a window only partly read is placed by its whole box, not by the one piece of it that was read", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Wall", [0, 0], 6000, 200, 3000);
    // A sill board standing wholly in front of the wall (y 105..145), read exactly, and a meshed frame in it (y -45..45), which isn't.
    const corners = [0, 1200].flatMap((z) => [[-600, -45], [600, -45], [600, 45], [-600, 45]].map(([x, y]) => `(${num(x!)},${num(y!)},${num(z)})`));
    const points = f.add("IFCCARTESIANPOINTLIST3D", `(${corners.join(",")})`);
    const faces = [[1, 3, 2], [1, 4, 3], [5, 6, 7], [5, 7, 8], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 4, 8], [3, 8, 7], [4, 1, 5], [4, 5, 8]];
    const frame = f.add("IFCTRIANGULATEDFACESET", `#${points},$,.T.,(${faces.map((t) => `(${t.join(",")})`).join(",")}),$`);
    const shape = f.body([f.extrude(f.rect(1200, 40, [0, 125]), 40), frame]);
    f.product("Level 1", "IFCWINDOW", "W", [3000, 0, 900], shape, "1200.,1200.", { tag: "W" });
    const { byName, linked } = plan(f.text());
    expect(get(byName, "W")).toMatchObject({ hostId: get(byName, "Wall").id, offset: 3000 });
    expect(linked).toEqual([]);
  });

  it("a wall of several layers holds the window in its thickness, on either side of its middle, and not the one in front of it", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // One wall of three layer solids: 100 brick, 60 insulation, 140 block (y -150..150), middle at y 0.
    const layer = (y0: number, y1: number) => f.extrude(f.rect(8000, y1 - y0, [4000, (y0 + y1) / 2]), 3000);
    f.product("Level 1", "IFCWALL", "Layered", [0, 0, 0], f.body([layer(-150, -50), layer(-50, 10), layer(10, 150)]), ".STANDARD.");
    // A second leaf in pieces, beyond the third window.
    wall(f, "Level 1", "Outer left", [4000, -300], 2000, 100, 3000);
    wall(f, "Level 1", "Outer right", [7200, -300], 800, 100, 3000);
    loose(f, "Level 1", "window", "In the brick", [1500, -100], 900, 1200, 1200, 0, 60);
    loose(f, "Level 1", "window", "In the block", [3200, 80], 900, 1200, 1200, 0, 60);
    loose(f, "Level 1", "window", "In front", [6600, -250], 900, 1200, 1200, 0, 60);
    const { byName, landed, linked } = plan(f.text());
    const host = get(byName, "Layered");
    expect(host).toMatchObject({ kind: "wall", thickness: 300 });
    expect(get(byName, "In the brick")).toMatchObject({ hostId: host.id, offset: 1500 });
    expect(get(byName, "In the block")).toMatchObject({ hostId: host.id, offset: 3200 });
    expect(byName.has("In front")).toBe(false);
    expect(hostVoidsOf(landed.elements, host.id)).toHaveLength(2);
    expect(linked).toEqual([{ label: "Windows", reason: IN_FRONT, count: 1 }]);
  });

  it.each([0, 25])("a window in the cavity at %i degrees whose inside sill board reaches past the leaf's middle stays linked", (deg) => {
    const a = (deg * Math.PI) / 180;
    const at = (along: number, across: number): [number, number] => [along * Math.cos(a) - across * Math.sin(a), along * Math.sin(a) + across * Math.cos(a)];
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Inner", [0, 0], 6000, 214, 3000, deg);
    wall(f, "Level 1", "Outer left", at(0, 230), 2400, 100, 3000, deg);
    wall(f, "Level 1", "Outer right", at(3600, 230), 2400, 100, 3000, deg);
    // The frame 173..287 from the leaf's middle, as in the first case here; a 40 mm board under it from there to 20 past the middle.
    const shape = f.body([f.extrude(f.rect(1200, 114, [0, 230]), 1200), f.extrude(f.rect(1200, 193, [0, 76.5]), 40)]);
    f.product("Level 1", "IFCWINDOW", "W", [...at(3000, 0), 900], shape, "1200.,1200.", { tag: "W", axis: [Math.cos(a), Math.sin(a), 0] });
    const { byName, landed, notes, linked } = plan(f.text());
    expect(byName.has("W")).toBe(false);
    expect(hostVoidsOf(landed.elements, get(byName, "Inner").id)).toEqual([]);
    expect(notes).toEqual([]);
    expect(linked).toEqual([{ label: "Windows", reason: IN_FRONT, count: 1 }]);
  });

  it("a door hung in front of a plain wall, with no second leaf behind it, stays linked", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Wall", [0, 0], 6000, 200, 3000);
    // A barn door: its back face 50 mm from the wall's face, nothing on its other side.
    loose(f, "Level 1", "door", "D", [1500, 210], 0, 900, 2100, 0, 120);
    const { byName, landed, linked } = plan(f.text());
    expect(byName.has("D")).toBe(false);
    expect(hostVoidsOf(landed.elements, get(byName, "Wall").id)).toEqual([]);
    expect(linked).toEqual([{ label: "Doors", reason: NONE, count: 1 }]);
  });

  it("stays linked when both leaves are whole and it stands within reach of each, and neither gets a hole", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    cavityWall(f, { outerWhole: true });
    // y -170..-110: 3 mm in front of the inner leaf, 10 mm behind the outer one; its middle in neither.
    loose(f, "Level 1", "window", "C", [3000, -140], 900, 1200, 1200, 0, 60);
    const { byName, landed, linked } = plan(f.text());
    expect(byName.has("C")).toBe(false);
    expect(linked).toEqual([{ label: "Windows", reason: "the file doesn't say which wall it is in, and it stands in front of 2 walls, so which one isn't clear", count: 1 }]);
    for (const name of ["Inner leaf", "Outer leaf"]) expect(hostVoidsOf(landed.elements, get(byName, name).id)).toEqual([]);
  });

  it("stays linked when the whole outer leaf is more than 150 mm beyond it: no cavity, and neither leaf gets a hole", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Inner leaf", [0, 0], 6000, 214, 3000);
    // Outer leaf face at y -357: the window (y -177..-117) stands 10 mm from the inner leaf and 180 mm from the outer.
    wall(f, "Level 1", "Outer leaf", [0, -407], 6000, 100, 3000);
    loose(f, "Level 1", "window", "C", [3000, -147], 900, 1200, 1200, 0, 60);
    const { byName, landed, linked } = plan(f.text());
    expect(byName.has("C")).toBe(false);
    expect(linked).toEqual([{ label: "Windows", reason: NONE, count: 1 }]);
    for (const name of ["Inner leaf", "Outer leaf"]) expect(hostVoidsOf(landed.elements, get(byName, name).id)).toEqual([]);
  });

  it("stays linked when it stands free, more than 150 mm from a wall, turned across it, or wider than it, even with a leaf behind", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    wall(f, "Level 1", "Long", [0, 0], 6000, 200, 3000);
    wall(f, "Level 1", "Short", [0, 5000], 1000, 200, 3000);
    // Outer-leaf heads above the doors, and a sill below the window, each too short to take one.
    wall(f, "Level 1", "Head far", [1050, -420], 900, 100, 900, 0, 2100);
    wall(f, "Level 1", "Head across", [4050, -300], 900, 100, 900, 0, 2100);
    wall(f, "Level 1", "Sill wide", [-100, 5330], 1200, 100, 900);
    loose(f, "Level 1", "door", "Free", [3000, 2000], 0, 900, 2100);
    // Back face 151 mm in front of the wall's face (y -100).
    loose(f, "Level 1", "door", "Far", [1500, -311], 0, 900, 2100, 0, 120);
    // Its x axis across the wall, 40 mm in front of it.
    loose(f, "Level 1", "door", "Across", [4500, -590], 0, 900, 2100, 90);
    // 1200 wide in front of a 1000 long wall.
    loose(f, "Level 1", "window", "Wide", [500, 5170], 900, 1200, 1200);
    const { byName, linked } = plan(f.text());
    for (const name of ["Free", "Far", "Across", "Wide"]) expect(byName.has(name)).toBe(false);
    expect(linked).toEqual([{ label: "Doors", reason: NONE, count: 3 }, { label: "Windows", reason: NONE, count: 1 }]);
  });

  it.each([10, 20, 30])("at %i degrees, reads its depth along the wall's own direction: in front of it at 100 mm, no wall's at 170 mm or more", (deg) => {
    const a = (deg * Math.PI) / 180;
    /** A point `along` the turned wall's axis and `across` to its right. */
    const at = (along: number, across: number): [number, number] => [along * Math.cos(a) + across * Math.sin(a), along * Math.sin(a) - across * Math.cos(a)];
    for (const [off, reason] of [[230, IN_FRONT], [300, NONE], [500, NONE], [700, NONE]] as const) {
      const f = IfcText.start();
      f.storey("Level 1", 0);
      wall(f, "Level 1", "Inner", [0, 0], 6000, 200, 3000, deg);
      // The outer leaf in pieces either side of the window, in the window's line.
      wall(f, "Level 1", "Outer left", at(0, off), 2400, 100, 3000, deg);
      wall(f, "Level 1", "Outer right", at(3600, off), 2400, 100, 3000, deg);
      // 1200 × 60, parallel to the wall, its middle `off` from the wall's axis: its back face `off` - 130 from the wall's face.
      loose(f, "Level 1", "window", "W", at(3000, off), 900, 1200, 1200, deg, 60);
      const { byName, linked } = plan(f.text());
      expect(byName.has("W")).toBe(false);
      expect(linked).toEqual([{ label: "Windows", reason, count: 1 }]);
    }
  });

  it.each([-177, -77])("finds the same turned cavity across a plan cell edge (y shift %i mm)", (shift) => {
    const a = Math.PI / 6;
    const at = (along: number, across: number): [number, number] => [along * Math.cos(a) - across * Math.sin(a), shift + along * Math.sin(a) + across * Math.cos(a)];
    for (const [gap, reason] of [[149, IN_FRONT], [151, NONE]] as const) {
      const f = IfcText.start();
      f.storey("Level 1", 0);
      wall(f, "Level 1", "Inner", at(0, 0), 6000, 200, 3000, 30);
      // The outer piece starts 99 mm past the jamb. At 149 mm beyond the window's face that is
      // about 179 mm along world y. Only the first shift puts a grid edge between the padded boxes.
      wall(f, "Level 1", "Outer", at(3699, 260 + gap + 50), 2301, 100, 3000, 30);
      loose(f, "Level 1", "window", "W", at(3000, 230), 900, 1200, 1200, 30, 60);
      const { byName, linked } = plan(f.text());
      expect(byName.has("W")).toBe(false);
      expect(linked).toEqual([{ label: "Windows", reason, count: 1 }]);
    }
  });

  it("a window standing in front of a wall in pieces doesn't count as one of its gaps' doors: the wall and its door still convert", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // One wall product in two pieces, 100 thick, with a door gap 1500..2400 that reaches its top; the door in the gap.
    const items = [[0, 1500], [2400, 6000]].map(([x0, x1]) => f.extrude(f.rect(x1! - x0!, 100, [(x0! + x1!) / 2, 0]), 2700));
    f.product("Level 1", "IFCWALL", "Pieces", [0, 0, 0], f.body(items), ".STANDARD.");
    loose(f, "Level 1", "door", "D", [1950, 0], 0, 900, 2700, 0, 100);
    // A window in the cavity in front of the second piece, with outer pieces either side of it.
    wall(f, "Level 1", "Outer left", [0, -150], 3700, 100, 2700);
    wall(f, "Level 1", "Outer right", [4700, -150], 1300, 100, 2700);
    loose(f, "Level 1", "window", "W", [4200, -150], 900, 1000, 1200, 0, 60);
    const { byName, landed, linked } = plan(f.text());
    const pieces = get(byName, "Pieces");
    expect(get(byName, "D")).toMatchObject({ hostId: pieces.id, offset: 1950 });
    expect(byName.has("W")).toBe(false);
    expect(hostVoidsOf(landed.elements, pieces.id).map((v) => v.elementId)).toEqual([get(byName, "D").id]);
    expect(linked).toEqual([{ label: "Windows", reason: IN_FRONT, count: 1 }]);
  });

  it("stays linked when the wall it stands in front of is on another level", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // A mezzanine level 1 m up: its two leaves stand 1000..4000, beside the door's middle.
    f.storey("Mezzanine", 1000);
    wall(f, "Mezzanine", "Upper", [0, 0], 6000, 200, 3000);
    wall(f, "Mezzanine", "Upper outer", [0, 330], 6000, 100, 3000);
    loose(f, "Level 1", "door", "D", [1500, 160], 0, 900, 2100, 0, 120);
    const { byName, linked } = plan(f.text(), hostModel([{ id: "L1", name: "Level 1", elevationMm: 0 }, { id: "L2", name: "Mezzanine", elevationMm: 1000 }]));
    expect(byName.has("Upper")).toBe(true);
    expect(byName.has("D")).toBe(false);
    expect(linked).toEqual([{ label: "Doors", reason: NONE, count: 1 }]);
  });

  it("names the wall's own state when the one wall it stands in front of stays on the linked model", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const shape = f.body([f.extrude(f.polygon([[0, -100], [6000, -100], [6000, 3000], [5800, 3000], [5800, 100], [0, 100]]), 3000)]);
    f.product("Level 1", "IFCWALL", "Corner", [0, 0, 0], shape, ".STANDARD.");
    // The outer leaf in pieces either side of the door, in its line.
    wall(f, "Level 1", "Outer left", [0, -160], 1500, 100, 3000);
    wall(f, "Level 1", "Outer right", [2500, -160], 3500, 100, 3000);
    loose(f, "Level 1", "door", "D", [2000, -160], 0, 900, 2100, 0, 120);
    const { byName, linked } = plan(f.text());
    expect(byName.has("D")).toBe(false);
    expect(linked).toContainEqual({ label: "Doors", reason: "the wall it stands in front of stays on the linked model", count: 1 });
  });

  it("a sub-frame standing in the cavity against the leaf keeps its own reason, beside the window's", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    cavityWall(f);
    loose(f, "Level 1", "window", "C", [3000, -230], 900, 1200, 1200, 0, 114);
    // Sub-frame sides 5 mm in front of the inner leaf, touching the window's back.
    const shape = (w: number) => f.body([f.extrude(f.rect(w, 66), 1260)]);
    f.product("Level 1", "IFCWINDOW", "stelkozijn", [2385, -145, 870], shape(30), "$,$");
    f.product("Level 1", "IFCWINDOW", "stelkozijn", [3615, -145, 870], shape(30), "$,$");
    const { byName, landed, linked } = plan(f.text());
    expect(byName.has("C")).toBe(false);
    expect(hostVoidsOf(landed.elements, get(byName, "Inner leaf").id)).toEqual([]);
    expect(linked).toHaveLength(2);
    expect(linked).toContainEqual({ label: "Windows", reason: IN_FRONT, count: 1 });
    expect(linked).toContainEqual({ label: "Windows", reason: expect.stringContaining("part of that one's frame"), count: 2 });
  });
});

/** A measured 114 mm frame filling a separate, rectangular 214 mm through-cut. */
function offsetFrame(degrees: number, across: number, cutWidth = 1200, cutDepth = 214, station = 3000) {
  const f = IfcText.start();
  f.storey("Level 1", 0);
  const a = degrees * Math.PI / 180, x = Math.cos(a), y = Math.sin(a);
  const host = wall(f, "Level 1", "Inner", [0, 0], 6000, 214, 3000, degrees);
  const frame = loose(f, "Level 1", "window", "W1", [3000 * x - across * y, 3000 * y + across * x], 900, 1200, 1200, degrees, 114);
  const at = f.place(f.storeyPlacements.get("Level 1") ?? null, f.axis3([station * x, station * y, 900], [0, 0, 1], [x, y, 0]));
  const hole = f.add("IFCOPENINGELEMENT", `${f.guid()},$,'Hole',$,$,#${at},#${f.body([f.extrude(f.rect(cutWidth, cutDepth), 1200)])},$,.OPENING.`);
  f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${host},#${hole}`);
  f.add("IFCRELFILLSELEMENT", `${f.guid()},$,$,$,#${hole},#${frame}`);
  return plan(f.text());
}

describe("a measured fill can stand off the axis of an explicitly cut wall", () => {
  it.each([
    [230, 1000, 214, 3000], // detached
    [45, 1000, 214, 3000], // inset
    [0, 1000, 214, 3000], // centered
    [0, 1200, 150, 3000], // recess
    [45, 1200, 214, 3500], // cut at the wrong station
  ])("does not move or enlarge a conflicting cut at offset %i, width %i, depth %i, station %i", (across, width, depth, station) => {
    const result = offsetFrame(0, across, width, depth, station);
    expect(result.byName.has("W1")).toBe(false);
    expect(result.byName.has("Inner")).toBe(false);
    expect(result.linked).toContainEqual(expect.objectContaining({ reason: expect.stringContaining("matching rectangular through-cut") }));
  });

  it("retains an inset frame and both fitting gaps in a wider opening", () => {
    const { landed } = offsetFrame(0, 45, 1300);
    const frame = Object.values(landed.elements).find(el => el.kind === "opening");
    if (!frame) throw new Error("Missing native window");
    expect(frame.position).toEqual({ x: 3000, y: 45 });
    expect(frame.values).toMatchObject({ "architecture.frame_depth": 114, "opening.cut_start_mm": 50, "opening.cut_end_mm": 50 });
    expect(measuredValue(landed.elements, frame.hostId, "qto.volume")).toBeCloseTo((6 * 3 - 1.3 * 1.2) * 0.214, 6);
  });

  it.each([[0, 0], [0, -230], [0, 230], [25, 230], [180, -230]])("keeps the cut on the wall and the frame at its own depth (%i degrees, %i mm)", (degrees, across) => {
    const a = degrees * Math.PI / 180;
    const normal = (p: { x: number; y: number }) => -p.x * Math.sin(a) + p.y * Math.cos(a);
    const check = (model: ModelState, station: number) => {
      const w = Object.values(model.elements).find(el => el.kind === "opening");
      if (!w) throw new Error("Missing native window");
      const host = model.elements[w.hostId];
      if (host?.kind !== "wall") throw new Error("Missing native host");
      const forward = (host.end.x - host.start.x) * Math.cos(a) + (host.end.y - host.start.y) * Math.sin(a) > 0;
      expect(Math.abs(w.offset - (forward ? station : 6000 - station))).toBeLessThan(0.1);
      expect(Math.abs(normal(w.position) - across)).toBeLessThan(0.1);
      expect(w.values?.["architecture.frame_depth"]).toBe(114);
      expect(hostVoidsOf(model.elements, w.hostId)).toHaveLength(1);
      expect(measuredValue(model.elements, w.hostId, "qto.volume")).toBeCloseTo((6 * 3 - 1.2 * 1.2) * 0.214, 3);
      const plan = planGraphicsOf(w, planGraphicsContext(model, { scale: 48, levelId: "L1", detail: "medium", drawing: "view" }));
      const polys = plan?.flatMap(g => g.form === "polyline" ? [g.points] : []) ?? [];
      const extremes = (points: readonly { x: number; y: number }[]) => [Math.min(...points.map(normal)), Math.max(...points.map(normal))].map(Math.round);
      expect(extremes(polys[0] ?? [])).toEqual([-107, 107]);
      expect(extremes(polys[1] ?? [])).toEqual([across - 57, across + 57]);
      const solids = classSolidsOf(w, { elements: model.elements, floorMm: 0 }, activeClassRegistry()) ?? [];
      expect(extremes(solids.flatMap(s => s.shape.form === "prism" ? s.shape.outline : []))).toEqual([across - 57, across + 57]);
      return w;
    };
    const { landed } = offsetFrame(degrees, across);
    const w = check(landed, 3000);
    const move = withUpgradePolicy(() => true, () => executeCommand(landed, { type: "move_elements", ids: [w.id], delta: { x: 800 * Math.cos(a), y: 800 * Math.sin(a) } }));
    if (!move.ok) throw new Error(JSON.stringify(move.error));
    check(move.model, 3800);
    const { text } = exportIfc({ model: move.model, project: { id: "source-depth", name: "Depth" }, timeStamp: "2026-12-01T00:00:00" });
    check(plan(text).landed, 3800);
  });
});
