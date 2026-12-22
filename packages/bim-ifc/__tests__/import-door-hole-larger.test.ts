/**
 * @jest-environment node
 *
 * A door or window whose stated size (OverallWidth, OverallHeight: its leaf or frame) is smaller than the opening
 * element it fills comes in at its own size, cutting the file's hole: its values say how far the hole reaches past it
 * on each side (`OPENING_CUT_KEYS`). One the file draws a little off its hole, with a size that fits it, goes in the
 * hole. One in a hole smaller than itself, or matching it, comes in as before: its own size and place, with no such
 * values. A model door with a larger hole goes out as an opening element of the hole's size and
 * comes back the same. Synthetic STEP only.
 *
 * Fails before this change: the hole was always the door's own size, so a leaf in a larger opening cut too small a
 * hole, a window drawn 10 mm off its opening came in 10 mm off, and the
 * export wrote the door's own size as its opening.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { hostVoidsOf, landImport, OPENING_CUT_KEYS, openingSillMm, type BimElement, type ModelState, type Opening } from "@permitzip/bim-kernel";
import { importIfc, scoreIfcImport, type IfcImportShapes, type IfcShapeMeasure } from "../src";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { exported, ofType } from "./a13a-ifc-support";
import { hostModel, IfcText } from "./i9-fixtures";

beforeAll(() => installFirstPartyAddOns());

const CUT = OPENING_CUT_KEYS;
const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Holes", disciplines: ["architecture"] };
const num = (n: number): string => (Number.isInteger(n) ? `${n}.` : String(n));

interface Box {
  /** Centre along the wall (x), mm. */
  readonly at: number;
  readonly across?: number;
  readonly width: number;
  readonly bottom: number;
  readonly height: number;
}

/**
 * A wall along x from 0, 6000 long, 200 thick and 2800 tall, with a door or window filling an opening element: the
 * opening and the door's body are boxes through the wall; the door states `stated` as its OverallWidth and Height.
 */
function file(kind: "door" | "window", opening: Box, body: Box, stated: { readonly width: number; readonly height: number }, openingBody?: (f: IfcText) => number): string {
  const f = IfcText.start();
  f.storey("Level 1", 0);
  const wall = f.wall("Level 1", "Wall", [0, 0], 6000, 200, 2800);
  const rel = f.storeyPlacements.get("Level 1") ?? null;
  const openingShape = openingBody ? openingBody(f) : f.body([f.extrude(f.rect(opening.width, 400), opening.height)]);
  const hole = f.add("IFCOPENINGELEMENT", `${f.guid()},$,'Opening',$,$,#${f.place(rel, f.axis3([opening.at, 0, opening.bottom]))},#${openingShape},$,.OPENING.`);
  f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${wall},#${hole}`);
  const shape = f.body([f.extrude(f.rect(body.width, 50), body.height)]);
  const rest = kind === "door" ? `${num(stated.height)},${num(stated.width)},.DOOR.,.SINGLE_SWING_LEFT.,$` : `${num(stated.height)},${num(stated.width)},.WINDOW.,.SINGLE_PANEL.,$`;
  const product = f.product("Level 1", kind === "door" ? "IFCDOOR" : "IFCWINDOW", kind === "door" ? "Door" : "Window", [body.at, body.across ?? 0, body.bottom], shape, rest, { tag: "D1" });
  f.add("IFCRELFILLSELEMENT", `${f.guid()},$,$,$,#${hole},#${product}`);
  return f.text();
}

function linkedReasons(plan: ReturnType<typeof importIfc>): string[] {
  return plan.report.classes.flatMap((c) => c.linked.flatMap((l) => Array<string>(l.count).fill(l.reason)));
}

function cutValues(el: BimElement | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries((el as Opening | undefined)?.values ?? {}).filter(([k]) => k.startsWith("opening.cut_")));
}

/** The hole an opening cuts: [from, to] along its wall and [bottom, top] above the wall's base. */
function hole(model: ModelState, opening: Opening): number[] {
  const p = hostVoidsOf(model.elements, opening.hostId).find((v) => v.elementId === opening.id)?.profile ?? [];
  const xs = p.map((q) => q.x), ys = p.map((q) => q.y);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

function imported(text: string) {
  const plan = importIfc(text, opts);
  const landed = landImport(opts.model, plan.records);
  const door = Object.values(landed.model.elements).find((e): e is Opening => e.kind === "opening");
  return { plan, model: landed.model, door };
}

describe("a door or window smaller than the opening it fills", () => {
  it("a leaf smaller than its opening: the leaf's size, cutting the file's opening", () => {
    // A 930 × 2620 leaf in a 1045 × 2710 opening, as one exporter writes its doors: the frame fills the rest.
    const { plan, model, door } = imported(file("door", { at: 2000, width: 1045, bottom: 0, height: 2710 }, { at: 2000, width: 930, bottom: 0, height: 2620 }, { width: 930, height: 2620 }));
    expect(linkedReasons(plan)).toEqual([]);
    expect(door).toMatchObject({ width: 930, height: 2620, offset: 2000 });
    expect(cutValues(door)).toEqual({ [CUT.start]: 57.5, [CUT.end]: 57.5, [CUT.above]: 90 });
    expect(hole(model, door!)).toEqual([1477.5, 2522.5, 0, 2710]);
  });

  it("an opening the same size as the door: no hole values, the record as before", () => {
    const { plan, model, door } = imported(file("door", { at: 2000, width: 900, bottom: 0, height: 2100 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(linkedReasons(plan)).toEqual([]);
    expect(cutValues(door)).toEqual({});
    expect(door?.values?.["opening.sill_mm"]).toBeUndefined();
    expect(hole(model, door!)).toEqual([1550, 2450, 0, 2100]);
  });

  it("a leaf off-centre in its opening: the hole reaches further on one side", () => {
    const { door, model } = imported(file("door", { at: 2050, width: 1100, bottom: 0, height: 2100 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(door).toMatchObject({ width: 900, offset: 2000 });
    expect(cutValues(door)).toEqual({ [CUT.start]: 50, [CUT.end]: 150 });
    expect(hole(model, door!)).toEqual([1500, 2600, 0, 2100]);
  });

  it("an opening below a window: the window keeps its sill and the hole reaches down", () => {
    const { door, model } = imported(file("window", { at: 3000, width: 1200, bottom: 870, height: 1330 }, { at: 3000, width: 1200, bottom: 1000, height: 1200 }, { width: 1200, height: 1200 }));
    expect(door).toMatchObject({ openingType: "window", width: 1200, height: 1200 });
    expect(door?.values?.["opening.sill_mm"]).toBe(1000);
    expect(cutValues(door)).toEqual({ [CUT.below]: 130 });
    expect(hole(model, door!)).toEqual([2400, 3600, 870, 2200]);
  });

  it("an opening below a window at the usual sill: no sill value, as before, and the hole reaches down", () => {
    const { door, model } = imported(file("window", { at: 3000, width: 1200, bottom: 870, height: 1230 }, { at: 3000, width: 1200, bottom: 900, height: 1200 }, { width: 1200, height: 1200 }));
    expect(door?.values?.["opening.sill_mm"]).toBeUndefined();
    expect(cutValues(door)).toEqual({ [CUT.below]: 30 });
    expect(hole(model, door!)).toEqual([2400, 3600, 870, 2100]);
  });

  it("a window whose stated size is its opening's, its frame drawn 10 mm up inside it: goes in the opening", () => {
    // The frame is 20 narrower and 20 shorter than the opening and centred in it; its bottom is 10 above the opening's.
    const { door, model } = imported(file("window", { at: 3000, width: 1200, bottom: 890, height: 1200 }, { at: 3000, width: 1180, bottom: 900, height: 1180 }, { width: 1200, height: 1200 }));
    expect(door).toMatchObject({ width: 1200, height: 1200 });
    expect(door?.values?.["opening.sill_mm"]).toBe(890);
    expect(cutValues(door)).toEqual({});
    expect(hole(model, door!)).toEqual([2400, 3600, 890, 2090]);
  });

  it("a door drawn 300 mm beside its same-size opening: stays where its body is, as before, with no hole values", () => {
    const { plan, model, door } = imported(file("door", { at: 2000, width: 900, bottom: 0, height: 2100 }, { at: 3200, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(linkedReasons(plan)).toEqual([]);
    expect(door).toMatchObject({ offset: 3200, width: 900, height: 2100 });
    expect(cutValues(door)).toEqual({});
    expect(hole(model, door!)).toEqual([2750, 3650, 0, 2100]);
  });

  it("a door drawn 60 mm beside its same-size opening: goes in the opening", () => {
    const { door } = imported(file("door", { at: 2000, width: 900, bottom: 0, height: 2100 }, { at: 2960, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(door).toMatchObject({ offset: 2000, width: 900 });
    expect(cutValues(door)).toEqual({});
  });

  // An opening drawn in elevation and pushed through the wall: `outline` is its face, along the wall (x) by height (y).
  const elevation = (outline: readonly (readonly [number, number])[]) => (f: IfcText) =>
    f.body([f.extrude(f.polygon(outline), 400, f.axis3([0, 200, 0], [0, -1, 0], [1, 0, 0]))]);

  it("an opening that is a box drawn in elevation is read the same as one drawn in plan", () => {
    const { door, model } = imported(file("door", { at: 2000, width: 1200, bottom: 0, height: 2100 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 },
      elevation([[-600, 0], [600, 0], [600, 2100], [-600, 2100]])));
    expect(cutValues(door)).toEqual({ [CUT.start]: 150, [CUT.end]: 150 });
    expect(hole(model, door!)).toEqual([1400, 2600, 0, 2100]);
  });

  it("an opening that isn't a box (a trapezoid 1200 at the bottom, 900 at the top): the door cuts its own size, as before", () => {
    const { plan, door, model } = imported(file("door", { at: 2000, width: 1200, bottom: 0, height: 2100 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 },
      elevation([[-600, 0], [600, 0], [450, 2100], [-450, 2100]])));
    expect(linkedReasons(plan)).toEqual([]);
    expect(door).toMatchObject({ offset: 2000, width: 900, height: 2100 });
    expect(cutValues(door)).toEqual({});
    expect(hole(model, door!)).toEqual([1550, 2450, 0, 2100]);
  });

  it.each([[50, 0], [200, 40]])("a %i mm deep box offset %i mm misses a wall face and cannot enlarge a through-hole", (depth, offset) => {
    const { door, model } = imported(file("door", { at: 2000, width: 1200, bottom: 0, height: 2100 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 },
      (f) => f.body([f.extrude(f.rect(1200, depth, [0, offset]), 2100)])));
    expect(cutValues(door)).toEqual({});
    expect(hole(model, door!)).toEqual([1550, 2450, 0, 2100]);
  });

  it("an opening box turned in plan against its wall: the door cuts its own size, as before", () => {
    const { door } = imported(file("door", { at: 2000, width: 1200, bottom: 0, height: 2100 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 },
      (f) => f.body([f.extrude(f.rect(1200, 400, [0, 0], [Math.cos(Math.PI / 12), Math.sin(Math.PI / 12)]), 2100)])));
    expect(door).toMatchObject({ offset: 2000, width: 900 });
    expect(cutValues(door)).toEqual({});
  });

  it("an opening smaller than the door: comes in as before, at its own size and place, with no hole values", () => {
    const { plan, model } = imported(file("door", { at: 2000, width: 900, bottom: 0, height: 2000 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(linkedReasons(plan)).toEqual([]);
    const door = plan.records.find((r) => r.kind === "opening");
    expect(door).toMatchObject({ offset: 2000, width: 900, height: 2100 });
    expect(cutValues(door)).toEqual({});
    expect(hole(model, door!)).toEqual([1550, 2450, 0, 2100]);
  });
});

describe("at the edges", () => {
  it.each([15, 25, 30])("in a wall turned %i degrees, a 900 leaf in a 1200 opening cuts the opening", (deg) => {
    const a = (deg * Math.PI) / 180;
    const u = [Math.cos(a), Math.sin(a)] as const;
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = f.wall("Level 1", "Wall", [0, 0], 6000, 200, 2800, deg);
    const rel = f.storeyPlacements.get("Level 1") ?? null;
    const at = [2000 * u[0], 2000 * u[1]] as const;
    const opening = f.add("IFCOPENINGELEMENT", `${f.guid()},$,'Opening',$,$,#${f.place(rel, f.axis3([at[0], at[1], 0], [0, 0, 1], [u[0], u[1], 0]))},#${f.body([f.extrude(f.rect(1200, 400), 2100)])},$,.OPENING.`);
    f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${wall},#${opening}`);
    const product = f.product("Level 1", "IFCDOOR", "Door", [at[0], at[1], 0], f.body([f.extrude(f.rect(900, 50), 2100)]), "2100.,900.,.DOOR.,.SINGLE_SWING_LEFT.,$", { tag: "D1", axis: [u[0], u[1], 0] });
    f.add("IFCRELFILLSELEMENT", `${f.guid()},$,$,$,#${opening},#${product}`);
    const { door, model } = imported(f.text());
    expect(door).toMatchObject({ offset: 2000, width: 900 });
    expect(cutValues(door)).toEqual({ [CUT.start]: 150, [CUT.end]: 150 });
    expect(hole(model, door!)).toEqual([1400, 2600, 0, 2100]);
  });

  it("an opening extruded a hair off plumb is still the box it is; one leaning 3 mm over its height isn't read", () => {
    const leaf = { at: 2000, width: 900, bottom: 0, height: 2100 } as const;
    const nearly = imported(file("door", { at: 2000, width: 1200, bottom: 0, height: 2100 }, leaf, { width: 900, height: 2100 },
      (f) => f.body([f.extrude(f.rect(1200, 400), 2100, null, [0.0000012, 0, 1])])));
    expect(cutValues(nearly.door)).toEqual({ [CUT.start]: 150, [CUT.end]: 150 });
    const leaning = imported(file("door", { at: 2000, width: 1200, bottom: 0, height: 2100 }, leaf, { width: 900, height: 2100 },
      (f) => f.body([f.extrude(f.rect(1200, 400), 2100, null, [3 / 2100, 0, 1])])));
    expect(cutValues(leaning.door)).toEqual({});
  });

  it("an opening 1 mm past the leaf on each side is the leaf's size; 2 mm past is cut", () => {
    const at1 = imported(file("door", { at: 2000, width: 902, bottom: 0, height: 2101 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(cutValues(at1.door)).toEqual({});
    const at2 = imported(file("door", { at: 2000, width: 904, bottom: 0, height: 2102 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(cutValues(at2.door)).toEqual({ [CUT.start]: 2, [CUT.end]: 2, [CUT.above]: 2 });
  });

  it("a door drawn 100 mm beside its same-size opening goes in it; 101 mm beside stays where it is", () => {
    const near = imported(file("door", { at: 2000, width: 900, bottom: 0, height: 2100 }, { at: 3000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(near.door).toMatchObject({ offset: 2000 });
    const far = imported(file("door", { at: 2000, width: 900, bottom: 0, height: 2100 }, { at: 3001, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(far.door).toMatchObject({ offset: 3001 });
    expect(cutValues(far.door)).toEqual({});
  });

  it("an opening that ends exactly at the wall's end is cut to it; one running past is cut to the end", () => {
    const flush = imported(file("door", { at: 5400, width: 1200, bottom: 0, height: 2100 }, { at: 5400, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(hole(flush.model, flush.door!)).toEqual([4800, 6000, 0, 2100]);
    const past = imported(file("door", { at: 5500, width: 1200, bottom: 0, height: 2100 }, { at: 5400, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 }));
    expect(hole(past.model, past.door!)).toEqual([4900, 6000, 0, 2100]);
  });
});

describe("two doors whose holes in the file would meet", () => {
  // Two 900 doors in one wall, each filling a 1400 opening at `at`.
  function two(at: readonly [number, number]): string {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = f.wall("Level 1", "Wall", [0, 0], 6000, 200, 2800);
    const rel = f.storeyPlacements.get("Level 1") ?? null;
    for (const x of at) {
      const hole = f.add("IFCOPENINGELEMENT", `${f.guid()},$,'Opening',$,$,#${f.place(rel, f.axis3([x, 0, 0]))},#${f.body([f.extrude(f.rect(1400, 400), 2100)])},$,.OPENING.`);
      f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${wall},#${hole}`);
      const product = f.product("Level 1", "IFCDOOR", "Door", [x, 0, 0], f.body([f.extrude(f.rect(900, 50), 2100)]), "2100.,900.,.DOOR.,.SINGLE_SWING_LEFT.,$", { tag: `D${x}` });
      f.add("IFCRELFILLSELEMENT", `${f.guid()},$,$,$,#${hole},#${product}`);
    }
    return f.text();
  }
  const holes = (text: string) => {
    const plan = importIfc(text, opts);
    const model = landImport(opts.model, plan.records).model;
    const doors = Object.values(model.elements).filter((e): e is Opening => e.kind === "opening").sort((a, b) => a.offset - b.offset);
    return { plan, values: doors.map(cutValues), holes: doors.map((d) => hole(model, d)) };
  };

  it("overlapping holes aren't cut: each door cuts its own size, as before, which create_hosted would also allow", () => {
    const { plan, values, holes: cut } = holes(two([2000, 3100]));
    expect(linkedReasons(plan)).toEqual([]);
    expect(values).toEqual([{}, {}]);
    expect(cut).toEqual([[1550, 2450, 0, 2100], [2650, 3550, 0, 2100]]);
  });

  it("holes that only touch are both cut, as create_hosted allows", () => {
    expect(holes(two([2000, 3400])).holes).toEqual([[1300, 2700, 0, 2100], [2700, 4100, 0, 2100]]);
  });

  it("holes side by side that don't meet are both cut", () => {
    const { values, holes: cut } = holes(two([2000, 3500]));
    expect(values).toEqual([{ [CUT.start]: 250, [CUT.end]: 250 }, { [CUT.start]: 250, [CUT.end]: 250 }]);
    expect(cut).toEqual([[1300, 2700, 0, 2100], [2800, 4200, 0, 2100]]);
  });
});

describe("a model door in a larger hole, through IFC and back", () => {
  function model(): ModelState {
    const m = twoLevels("door-hole-round-trip");
    m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { thicknessMm: 200, heightMm: 2800 } });
    m.ok({ type: "create_hosted", elementId: "d", kind: "opening", openingType: "door", hostId: "w", s: 2000, side: 1, mark: "D1", size: { widthMm: 930, heightMm: 2100 }, values: { [CUT.start]: 40, [CUT.end]: 75, [CUT.above]: 90 } });
    m.ok({ type: "create_hosted", elementId: "win", kind: "opening", openingType: "window", hostId: "w", s: 4000, side: 1, mark: "W1", size: { widthMm: 1200, heightMm: 1200 }, values: { "opening.sill_mm": 900, [CUT.below]: 30 } });
    return m.head;
  }

  it("writes the opening element at the hole's size and the door at its own", () => {
    const { file } = exported(model());
    const door = ofType(file, "IFCDOOR")[0];
    expect(door?.args[8]).toEqual({ kind: "number", value: 2100 });
    expect(door?.args[9]).toEqual({ kind: "number", value: 930 });
    expect(ofType(file, "IFCOPENINGELEMENT")).toHaveLength(2);
  });

  it("reads back the same door, window and holes", () => {
    const source = model();
    const { text } = exported(source);
    const back = importIfc(text, { ...opts, model: hostModel([{ id: "L1", name: "Level 1", elevationMm: 0 }, { id: "L2", name: "Level 2", elevationMm: 4000 }]) });
    expect(linkedReasons(back).filter((r) => /hole/.test(r))).toEqual([]);
    const landed = landImport(back.records.length ? hostModel([{ id: "L1", name: "Level 1", elevationMm: 0 }, { id: "L2", name: "Level 2", elevationMm: 4000 }]) : opts.model, back.records).model;
    const openings = Object.values(landed.elements).filter((e): e is Opening => e.kind === "opening").sort((a, b) => a.offset - b.offset);
    const original = [source.elements.d, source.elements.win] as Opening[];
    expect(openings.map((o) => [o.openingType, o.width, o.height, o.offset, cutValues(o), openingSillMm(o, landed.elements)])).toEqual(
      original.map((o) => [o.openingType, o.width, o.height, o.offset, cutValues(o), openingSillMm(o, source.elements)]),
    );
    expect(openings.map((o) => hole(landed, o))).toEqual(original.map((o) => hole(source, o)));
  });

  it("exports, imports and exports again to the same doors, windows and holes", () => {
    const levels = [{ id: "L1", name: "Level 1", elevationMm: 0 }, { id: "L2", name: "Level 2", elevationMm: 4000 }];
    const source = model();
    const first = exported(source);
    const back = landImport(hostModel(levels), importIfc(first.text, { ...opts, model: hostModel(levels) }).records).model;
    const second = exported(back);
    // What each export says about the doors, windows and holes: stated sizes, and every rectangle and extrusion
    // (the walls', the leaves' and the opening elements'), as sorted lists, so ids and GUIDs don't matter.
    const said = (file: typeof first.file) => ({
      doors: ofType(file, "IFCDOOR").map((e) => [e.args[8], e.args[9]]),
      windows: ofType(file, "IFCWINDOW").map((e) => [e.args[8], e.args[9]]),
      openings: ofType(file, "IFCOPENINGELEMENT").length,
      rectangles: ofType(file, "IFCRECTANGLEPROFILEDEF").map((e) => JSON.stringify([e.args[3], e.args[4]])).sort(),
      depths: ofType(file, "IFCEXTRUDEDAREASOLID").map((e) => JSON.stringify(e.args[3])).sort(),
      points: ofType(file, "IFCCARTESIANPOINT").map((e) => JSON.stringify(e.args[0])).sort(),
    });
    expect(said(second.file)).toEqual(said(first.file));
    // And the second export reads back to the source's openings, reach and holes.
    const again = landImport(hostModel(levels), importIfc(second.text, { ...opts, model: hostModel(levels) }).records).model;
    const openings = (m: ModelState) => Object.values(m.elements).filter((e): e is Opening => e.kind === "opening").sort((a, b) => a.offset - b.offset);
    expect(openings(again).map((o) => [o.openingType, o.width, o.height, o.offset, cutValues(o), openingSillMm(o, again.elements), hole(again, o)])).toEqual(
      openings(source).map((o) => [o.openingType, o.width, o.height, o.offset, cutValues(o), openingSillMm(o, source.elements), hole(source, o)]),
    );
  });
});

describe("the import score of a door or window in a larger hole", () => {
  const box = (min: readonly [number, number, number], max: readonly [number, number, number]): IfcShapeMeasure => ({
    minMm: min,
    maxMm: max,
    volumeM3: ((max[0] - min[0]) * (max[1] - min[1]) * (max[2] - min[2])) / 1e9,
    closed: true,
    triangles: 12,
  });
  // The file's door body and opening as the engine would draw them, and ours: the frame fills the hole beside and
  // above the door, a reach below is left open.
  function scored(text: string, name: string, body: IfcShapeMeasure, opening: IfcShapeMeasure, ours: IfcShapeMeasure) {
    const guid = (entity: string) => new RegExp(`${entity}\\('([^']+)'`).exec(text)![1]!;
    const door = guid(name === "Door" ? "IFCDOOR" : "IFCWINDOW");
    const shapes: IfcImportShapes = {
      engine: "hand-written boxes",
      original: new Map([[door, body], [guid("IFCOPENINGELEMENT"), opening]]),
      native(model: ModelState) {
        const out = new Map<string, IfcShapeMeasure>();
        for (const el of Object.values(model.elements)) if ((Reflect.get(el, "provenance") as { ifcGlobalId?: string } | undefined)?.ifcGlobalId === door) out.set(el.id, ours);
        return out;
      },
    };
    return scoreIfcImport(text, { fileName: "hole.ifc", host: hostModel(), shapes }).objects.find((o) => o.name === name);
  }

  it("a 900 leaf in a 1200 opening, brought in exactly, is within: the file's leaf is compared with our door, not our hole", () => {
    const text = file("door", { at: 2000, width: 1200, bottom: 0, height: 2100 }, { at: 2000, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 });
    const row = scored(text, "Door", box([1550, -25, 0], [2450, 25, 2100]), box([1400, -200, 0], [2600, 200, 2100]), box([1400, -100, 0], [2600, 100, 2100]));
    expect(row).toMatchObject({ outcome: "redrawn", fit: "within", openingOffMm: 0, openingWidthMm: 0, openingHeightMm: 0 });
    expect(row?.bodyBeyondTrim).toBeUndefined();
  });

  it("a window at sill 1000 in an opening reaching 130 below it is within", () => {
    const text = file("window", { at: 3000, width: 1200, bottom: 870, height: 1230 }, { at: 3000, width: 1200, bottom: 1000, height: 1100 }, { width: 1200, height: 1100 });
    const row = scored(text, "Window", box([2400, -25, 1000], [3600, 25, 2100]), box([2400, -200, 870], [3600, 200, 2100]), box([2400, -100, 1000], [3600, 100, 2100]));
    expect(row).toMatchObject({ outcome: "redrawn", fit: "within", openingOffMm: 0, openingHeightMm: 0 });
    expect(row?.bodyBeyondTrim).toBeUndefined();
  });

  it("checks a measured frame across the wall independently from the void", () => {
    const text = file("window", { at: 3000, width: 1200, bottom: 900, height: 1200 }, { at: 3000, across: 230, width: 1200, bottom: 900, height: 1200 }, { width: 1200, height: 1200 });
    const frame = box([2400, 205, 900], [3600, 255, 2100]);
    const hole = box([2400, -200, 900], [3600, 200, 2100]);
    expect(scored(text, "Window", frame, hole, frame)).toMatchObject({ fit: "within", ownBodyOffMm: 0, openingOffMm: 0 });
    const wrong = box([2400, -25, 900], [3600, 25, 2100]);
    expect(scored(text, "Window", frame, hole, wrong)).toMatchObject({ fit: "off", ownBodyOffMm: 230 });
  });

  it("a door drawn 300 mm beside its opening stays there, and the score says off", () => {
    const text = file("door", { at: 2000, width: 900, bottom: 0, height: 2100 }, { at: 3200, width: 900, bottom: 0, height: 2100 }, { width: 900, height: 2100 });
    const row = scored(text, "Door", box([2750, -25, 0], [3650, 25, 2100]), box([1550, -200, 0], [2450, 200, 2100]), box([2750, -100, 0], [3650, 100, 2100]));
    expect(row).toMatchObject({ fit: "off", openingOffMm: 1200 });
  });
});
