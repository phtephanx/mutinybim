/**
 * @jest-environment node
 *
 * An opening with nothing in it (an `IfcOpeningElement` no door or window fills): a pass-through, a doorless arch,
 * a services hole, a stair or shaft hole. In a wall, one that is a box cut right through it square to it comes in as
 * the wall's own opening (the model's plain `opening`), the box clipped to the wall; any other stays linked with the
 * wall and says why. In a flat slab, one that is an upright solid of straight edges right through it comes in as a
 * hole in the slab; any other keeps the slab linked and says why. A wall's doorless opening goes out as the opening
 * element itself, so export, import and export again give the same wall, openings and doors. Synthetic STEP only.
 *
 * Fails before this change: every wall with an empty opening stayed linked ("a wall here only holds a hole a door or
 * window fills"), every slab with a separately cut opening stayed linked, and a model opening nothing fills went out
 * as a solid box standing in its own hole, which read back as a generic model.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { hostVoidsOf, landImport, openingSillMm, validateModel, type BimElement, type ModelState, type Opening, type Slab } from "@permitzip/bim-kernel";
import { importIfc } from "../src";
import { Log, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { exported, ofType } from "./a13a-ifc-support";
import { hostModel, IfcText } from "./i9-fixtures";

beforeAll(() => installFirstPartyAddOns());

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Empty openings", disciplines: ["architecture"] };
const num = (n: number): string => (Number.isInteger(n) ? `${n}.` : String(n));

type Schema = "IFC4" | "IFC2X3";

/** A box hole: centre along the wall `at`, `width`, from `bottom` up `height`, `depth` across centred on `across`. */
interface Hole {
  readonly at: number;
  readonly width: number;
  readonly bottom: number;
  readonly height: number;
  readonly depth?: number;
  readonly across?: number;
  readonly tag?: string;
  readonly objectType?: string;
}

/** An opening element in `host`, placed at `at` in the storey's frame, with `shape` as its body; returns its id. */
function openingIn(f: IfcText, schema: Schema, host: number, at: readonly [number, number, number], shape: number, o: { tag?: string; objectType?: string; axis?: readonly [number, number, number] } = {}): number {
  const rel = f.storeyPlacements.get("Level 1") ?? null;
  const head = `${f.guid()},$,'Opening',$,${o.objectType ? `'${o.objectType}'` : "$"},#${f.place(rel, f.axis3(at, undefined, o.axis))},#${shape},${o.tag ? `'${o.tag}'` : "$"}`;
  const id = f.add("IFCOPENINGELEMENT", schema === "IFC4" ? `${head},.OPENING.` : head);
  f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${host},#${id}`);
  return id;
}

function fileText(f: IfcText, schema: Schema): string {
  return schema === "IFC4" ? f.text() : f.text().replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('IFC2X3'))");
}

/** A wall along x (turned `deg`) from 0, 6000 long, 200 thick, 2800 tall, with these empty openings. */
function wallFile(holes: readonly Hole[], extra: { deg?: number; schema?: Schema; door?: Hole; body?: (f: IfcText) => number } = {}): string {
  const schema = extra.schema ?? "IFC4";
  const f = IfcText.start();
  f.storey("Level 1", 0);
  const a = ((extra.deg ?? 0) * Math.PI) / 180;
  const u = [Math.cos(a), Math.sin(a)] as const;
  const shape = extra.body ? extra.body(f) : f.body([f.extrude(f.rect(6000, 200, [3000, 0]), 2800)]);
  const wall = f.product("Level 1", "IFCWALL", "Wall", [0, 0, 0], shape, schema === "IFC4" ? ".STANDARD." : "", { axis: [u[0], u[1], 0] });
  const at = (along: number, z: number) => [along * u[0], along * u[1], z] as const;
  for (const h of holes) {
    openingIn(f, schema, wall, at(h.at, h.bottom), f.body([f.extrude(f.rect(h.width, h.depth ?? 400, [0, h.across ?? 0]), h.height)]), { tag: h.tag, objectType: h.objectType, axis: [u[0], u[1], 0] });
  }
  if (extra.door) {
    const d = extra.door;
    const hole = openingIn(f, schema, wall, at(d.at, d.bottom), f.body([f.extrude(f.rect(d.width, 400), d.height)]), { axis: [u[0], u[1], 0] });
    const product = f.product("Level 1", "IFCDOOR", "Door", at(d.at, d.bottom), f.body([f.extrude(f.rect(d.width, 50), d.height)]), schema === "IFC4" ? `${num(d.height)},${num(d.width)},.DOOR.,.SINGLE_SWING_LEFT.,$` : `${num(d.height)},${num(d.width)}`, { tag: "D1", axis: [u[0], u[1], 0] });
    f.add("IFCRELFILLSELEMENT", `${f.guid()},$,$,$,#${hole},#${product}`);
  }
  return fileText(f, schema);
}

function linkedReasons(plan: ReturnType<typeof importIfc>): string[] {
  return plan.report.classes.flatMap((c) => c.linked.flatMap((l) => Array<string>(l.count).fill(l.reason)));
}

function imported(text: string) {
  const plan = importIfc(text, opts);
  const landed = landImport(opts.model, plan.records);
  const openings = Object.values(landed.model.elements).filter((e): e is Opening => e.kind === "opening").sort((a, b) => a.offset - b.offset);
  return { plan, model: landed.model, dropped: landed.dropped, openings };
}

/** The hole an opening cuts: [from, to] along its wall and [bottom, top] above the wall's base. */
function hole(model: ModelState, opening: Opening): number[] {
  const p = hostVoidsOf(model.elements, opening.hostId).find((v) => v.elementId === opening.id)?.profile ?? [];
  const xs = p.map((q) => q.x), ys = p.map((q) => q.y);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

const holes = (m: ModelState, os: readonly Opening[]) => os.map((o) => hole(m, o));

describe("an opening with nothing in it, in a wall", () => {
  it("a pass-through from the floor comes in as the wall's own opening, the file's size and place", () => {
    const { plan, model, dropped, openings } = imported(wallFile([{ at: 2000, width: 1000, bottom: 0, height: 2100, tag: "P1" }]));
    expect(linkedReasons(plan)).toEqual([]);
    expect(dropped).toEqual([]);
    expect(openings.map((o) => [o.openingType, o.mark, o.offset, o.width, o.height, openingSillMm(o, model.elements)])).toEqual([["opening", "P1", 2000, 1000, 2100, 0]]);
    expect(holes(model, openings)).toEqual([[1500, 2500, 0, 2100]]);
    expect(validateModel(model)).toEqual([]);
    // It keeps the opening element's own GlobalId, apart from the wall's.
    const wall = Object.values(model.elements).find((e) => e.kind === "wall") as BimElement & { provenance?: { ifcGlobalId?: string } };
    expect((openings[0] as Opening & { provenance?: { ifcGlobalId?: string } }).provenance?.ifcGlobalId).not.toBe(wall.provenance?.ifcGlobalId);
  });

  it("a services hole keeps its sill; one at the usual 900 sill is written without one", () => {
    const { openings, model } = imported(wallFile([{ at: 1000, width: 300, bottom: 1500, height: 300 }, { at: 3000, width: 600, bottom: 900, height: 400 }]));
    expect(openings.map((o) => [o.offset, o.width, o.height, o.values?.["opening.sill_mm"], openingSillMm(o, model.elements)])).toEqual([[1000, 300, 300, 1500, 1500], [3000, 600, 400, undefined, 900]]);
  });

  it("several in one wall, at both ends and touching its top and its foot, each clipped to the wall", () => {
    const { plan, model, openings } = imported(wallFile([
      { at: 300, width: 600, bottom: 0, height: 2100 }, // flush with the start
      { at: 5900, width: 600, bottom: 1000, height: 800 }, // runs 200 past the end
      { at: 2500, width: 400, bottom: 2400, height: 1000 }, // runs 600 above the top
      { at: 4000, width: 400, bottom: -300, height: 900 }, // starts 300 below the foot
    ]));
    expect(linkedReasons(plan)).toEqual([]);
    expect(holes(model, openings)).toEqual([[0, 600, 0, 2100], [2300, 2700, 2400, 2800], [3800, 4200, 0, 600], [5600, 6000, 1000, 1800]]);
    expect(validateModel(model)).toEqual([]);
  });

  it("in a wall turned 25 degrees, the same opening along it", () => {
    const { plan, model, openings } = imported(wallFile([{ at: 2000, width: 1300, bottom: 0, height: 2100 }], { deg: 25 }));
    expect(linkedReasons(plan)).toEqual([]);
    expect(holes(model, openings)).toEqual([[1350, 2650, 0, 2100]]);
  });

  it.each(["IFC4", "IFC2X3"] as const)("reads the same from an %s file", (schema) => {
    const { plan, model, openings } = imported(wallFile([{ at: 2000, width: 1000, bottom: 0, height: 2100 }], { schema, door: { at: 4500, width: 900, bottom: 0, height: 2100 } }));
    expect(linkedReasons(plan)).toEqual([]);
    expect(openings.map((o) => o.openingType)).toEqual(["opening", "door"]);
    expect(holes(model, openings)).toEqual([[1500, 2500, 0, 2100], [4050, 4950, 0, 2100]]);
  });

  it("an opening type this exporter names in ObjectType comes back; any other ObjectType is a plain opening", () => {
    const { openings } = imported(wallFile([{ at: 1500, width: 1000, bottom: 0, height: 2100, objectType: "cased_opening" }, { at: 4000, width: 1000, bottom: 0, height: 2100, objectType: "Rectangular Opening" }]));
    expect(openings.map((o) => o.openingType)).toEqual(["cased_opening", "opening"]);
  });

  it("an ObjectType that names glass (skylight, glazing) or is longer than an opening type may be comes back a plain opening", () => {
    const long = "a".repeat(41);
    const { plan, openings, model } = imported(wallFile([
      { at: 1000, width: 800, bottom: 0, height: 2100, objectType: "skylight" },
      { at: 3000, width: 800, bottom: 0, height: 2100, objectType: "glazing" },
      { at: 5000, width: 800, bottom: 0, height: 2100, objectType: long },
    ]));
    expect(linkedReasons(plan)).toEqual([]);
    expect(openings.map((o) => o.openingType)).toEqual(["opening", "opening", "opening"]);
    expect(validateModel(model)).toEqual([]);
  });

  it("an opening the wall's whole length keeps the wall linked and says why, full height or part way up", () => {
    for (const h of [{ bottom: 0, height: 2800 }, { bottom: 1000, height: 500 }]) {
      const { plan, openings } = imported(wallFile([{ at: 3000, width: 6400, ...h }]));
      expect(openings).toEqual([]);
      expect(linkedReasons(plan)).toEqual(["an opening with nothing in it runs the wall's whole length, so no wall, or a wall cut in two, would be left"]);
    }
  });

  it("a big niche, part way through, keeps the wall linked and says so; a small one comes in without it, with a note, as before", () => {
    const big = imported(wallFile([{ at: 2000, width: 1000, bottom: 0, height: 2100, depth: 60, across: 70 }]));
    expect(linkedReasons(big.plan)).toEqual(["the file gives it 1 opening with nothing in it (it stops part way through the wall), and a wall here only holds a door, a window, or an opening that is a box cut right through it square to it, so it would come in solid there"]);
    const small = imported(wallFile([{ at: 2000, width: 100, bottom: 1000, height: 100, depth: 60, across: 70 }]));
    expect(linkedReasons(small.plan)).toEqual([]);
    expect(small.openings).toEqual([]);
    expect(small.plan.report.notes.some((n) => /came in without the file's 1 opening with nothing in it/.test(n))).toBe(true);
  });

  it("a hole that isn't a box square to the wall (a trapezoid) keeps the wall linked and says why", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = f.product("Level 1", "IFCWALL", "Wall", [0, 0, 0], f.body([f.extrude(f.rect(6000, 200, [3000, 0]), 2800)]), ".STANDARD.");
    const trapezoid = f.body([f.extrude(f.polygon([[-600, 0], [600, 0], [450, 2100], [-450, 2100]]), 400, f.axis3([0, 200, 0], [0, -1, 0], [1, 0, 0]))]);
    openingIn(f, "IFC4", wall, [2000, 0, 0], trapezoid);
    const { plan, openings } = imported(f.text());
    expect(openings).toEqual([]);
    expect(linkedReasons(plan)).toEqual([expect.stringContaining("1 opening with nothing in it (it isn't a box square to the wall)")]);
  });

  it.each(["hollow", "two wedges"])("doesn't cut a full rectangular hole for a %s profile with the same outer corners", (shape) => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = f.wall("Level 1", "Wall", [0, 0], 6000, 200, 2800);
    const solids = shape === "hollow"
      ? [f.extrude(f.add("IFCRECTANGLEHOLLOWPROFILEDEF", `.AREA.,$,#${f.axis2([0, 0])},1200.,400.,40.,$,$`), 2100)]
      : [-600, 600].map((x) => f.extrude(f.polygon([[-600, -200], [600, -200], [x, 200]]), 2100));
    openingIn(f, "IFC4", wall, [2000, 0, 0], f.body(solids));
    const { plan, openings } = imported(f.text());
    expect(openings).toEqual([]);
    expect(linkedReasons(plan)).toEqual([expect.stringContaining("isn't a box square to the wall")]);
  });

  it("a box 1 mm off square is still a box; 2 mm off isn't", () => {
    const skew = (off: number) => (f: IfcText) => f.body([f.extrude(f.polygon([[-500, -200], [500, -200], [500 + off, 200], [-500 + off, 200]]), 2100)]);
    for (const [off, comes] of [[1, true], [2, false]] as const) {
      const f = IfcText.start();
      f.storey("Level 1", 0);
      const wall = f.product("Level 1", "IFCWALL", "Wall", [0, 0, 0], f.body([f.extrude(f.rect(6000, 200, [3000, 0]), 2800)]), ".STANDARD.");
      openingIn(f, "IFC4", wall, [2000, 0, 0], skew(off)(f));
      expect(imported(f.text()).openings.length > 0).toBe(comes);
    }
  });

  it("two empty openings that overlap keep the wall linked; two that only touch both come in", () => {
    const over = imported(wallFile([{ at: 2000, width: 1000, bottom: 0, height: 2100 }, { at: 2800, width: 1000, bottom: 1000, height: 600 }]));
    expect(linkedReasons(over.plan)).toEqual(["an opening with nothing in it overlaps another opening in it, and a wall here keeps its openings apart"]);
    const touch = imported(wallFile([{ at: 2000, width: 1000, bottom: 0, height: 2100 }, { at: 3000, width: 1000, bottom: 0, height: 2100 }]));
    expect(linkedReasons(touch.plan)).toEqual([]);
    expect(holes(touch.model, touch.openings)).toEqual([[1500, 2500, 0, 2100], [2500, 3500, 0, 2100]]);
  });

  it("an empty opening over a door's hole keeps the wall and its door linked", () => {
    const { plan, openings } = imported(wallFile([{ at: 2300, width: 600, bottom: 1500, height: 400 }], { door: { at: 2000, width: 900, bottom: 0, height: 2100 } }));
    expect(openings).toEqual([]);
    expect(linkedReasons(plan).sort()).toEqual(["an opening with nothing in it overlaps another opening in it, and a wall here keeps its openings apart", "the wall it is in stays on the linked model"]);
  });

  it("in a wall whose top slopes, an empty opening isn't brought in: the wall stays linked and says why", () => {
    // A 3400 tall wall whose top is cut by a plane from 2800 at its start to 3400 at its end, as Revit writes one.
    const sloped = (f: IfcText) => {
      const l = Math.hypot(600, 6000);
      const plane = f.add("IFCPLANE", `#${f.axis3([0, 0, 2800], [-600 / l, 0, 6000 / l])}`);
      const solid = f.add("IFCBOOLEANCLIPPINGRESULT", `.DIFFERENCE.,#${f.extrude(f.rect(6000, 200, [3000, 0]), 3400)},#${f.add("IFCHALFSPACESOLID", `#${plane},.F.`)}`);
      return f.body([solid], "Body", "Clipping");
    };
    const { plan, openings } = imported(wallFile([{ at: 2000, width: 1000, bottom: 0, height: 2100 }], { body: sloped }));
    expect(openings).toEqual([]);
    expect(linkedReasons(plan)).toEqual([expect.stringContaining("(its wall's top or foot isn't level)")]);
  });

  it("an imported opening can be resized, and undo brings back the file's size", () => {
    const { model, openings } = imported(wallFile([{ at: 2000, width: 1000, bottom: 0, height: 2100 }]));
    const id = openings[0]!.id;
    const m = new Log(model);
    const before = hole(m.head, m.head.elements[id] as Opening);
    const edited = m.ok({ type: "set_element_values", elementIds: [id], values: { "opening.sill_mm": 300 } });
    expect(hole(m.head, m.head.elements[id] as Opening)).toEqual([1500, 2500, 300, 2400]);
    m.ok({ type: "undo", revision: edited.revision });
    expect(hole(m.head, m.head.elements[id] as Opening)).toEqual(before);
  });
});

/** A 6000 × 4000 slab 200 thick, its top at 0, with these openings: each a shape the test draws, placed at `at`. */
function slabFile(openings: readonly { at: readonly [number, number, number]; shape: (f: IfcText) => number; fill?: boolean }[], extra: { schema?: Schema; body?: (f: IfcText) => number } = {}): string {
  const schema = extra.schema ?? "IFC4";
  const f = IfcText.start();
  f.storey("Level 1", 0);
  const body = extra.body ? extra.body(f) : f.body([f.extrude(f.rect(6000, 4000, [3000, 2000]), 200)]);
  const slab = f.product("Level 1", "IFCSLAB", "Slab", [0, 0, -200], body, schema === "IFC4" ? ".FLOOR." : ".FLOOR.");
  for (const o of openings) {
    const id = openingIn(f, schema, slab, o.at, o.shape(f));
    if (o.fill) {
      const hatch = f.product("Level 1", "IFCDOOR", "Hatch", o.at, f.body([f.extrude(f.rect(800, 800), 50)]), "800.,800.,.TRAPDOOR.,.SINGLE_SWING_LEFT.,$");
      f.add("IFCRELFILLSELEMENT", `${f.guid()},$,$,$,#${id},#${hatch}`);
    }
  }
  return fileText(f, schema);
}

const box = (x: number, y: number, h = 400) => (f: IfcText) => f.body([f.extrude(f.rect(x, y), h)]);

function slabOf(text: string) {
  const plan = importIfc(text, opts);
  const landed = landImport(opts.model, plan.records);
  const slab = Object.values(landed.model.elements).find((e): e is Slab => e.kind === "slab");
  const holes = slab?.placement?.kind === "area" ? slab.placement.holes ?? [] : [];
  return { plan, slab, holes, dropped: landed.dropped };
}

/** A ring's corners as sorted strings, so where it starts and which way it runs don't matter. */
const corners = (ring: readonly { x: number; y: number }[]) => ring.map((q) => `${q.x},${q.y}`).sort();

describe("an opening with nothing in it, in a slab", () => {
  it.each(["IFC4", "IFC2X3"] as const)("a shaft hole right through it comes in as the slab's hole (%s)", (schema) => {
    const { plan, slab, holes, dropped } = slabOf(slabFile([{ at: [3000, 2000, -300], shape: box(1000, 1500) }], { schema }));
    expect(linkedReasons(plan)).toEqual([]);
    expect(dropped).toEqual([]);
    expect(slab?.thickness).toBe(200);
    expect(holes.map(corners)).toEqual([corners([{ x: 2500, y: 1250 }, { x: 3500, y: 1250 }, { x: 3500, y: 2750 }, { x: 2500, y: 2750 }])]);
  });

  it("an L-shaped stair hole and a second box both come in", () => {
    const L = (f: IfcText) => f.body([f.extrude(f.polygon([[0, 0], [2000, 0], [2000, 800], [800, 800], [800, 2000], [0, 2000]]), 200)]);
    const { plan, holes } = slabOf(slabFile([{ at: [500, 500, -200], shape: L }, { at: [4500, 2000, -200], shape: box(600, 600, 200) }]));
    expect(linkedReasons(plan)).toEqual([]);
    expect(holes.map(corners).sort()).toEqual([
      corners([{ x: 500, y: 500 }, { x: 2500, y: 500 }, { x: 2500, y: 1300 }, { x: 1300, y: 1300 }, { x: 1300, y: 2500 }, { x: 500, y: 2500 }]),
      corners([{ x: 4200, y: 1700 }, { x: 4800, y: 1700 }, { x: 4800, y: 2300 }, { x: 4200, y: 2300 }]),
    ].sort());
  });

  it("a round hole keeps the slab linked and says why", () => {
    const { plan, slab } = slabOf(slabFile([{ at: [3000, 2000, -300], shape: (f) => f.body([f.extrude(f.circle(300), 400)]) }]));
    expect(slab).toBeUndefined();
    expect(linkedReasons(plan)).toEqual(["an opening the file cuts through it is round, and a slab here keeps only holes of straight edges"]);
  });

  it("a hole at the slab's edge keeps it linked and says why", () => {
    const { plan, slab } = slabOf(slabFile([{ at: [6000, 2000, -300], shape: box(1000, 1000) }]));
    expect(slab).toBeUndefined();
    expect(linkedReasons(plan)).toEqual([expect.stringMatching(/^the holes its openings cut can't be kept \(hole 1 must sit strictly inside the outline/)]);
  });

  it("one that stops part way through keeps it linked; one past both faces is the hole", () => {
    const part = slabOf(slabFile([{ at: [3000, 2000, -100], shape: box(1000, 1000, 200) }]));
    expect(linkedReasons(part.plan)).toEqual(["an opening the file cuts into it stops part way through it, and a slab here only keeps holes right through it"]);
    const past = slabOf(slabFile([{ at: [3000, 2000, -1000], shape: box(1000, 1000, 2000) }]));
    expect(linkedReasons(past.plan)).toEqual([]);
    expect(past.holes).toHaveLength(1);
  });

  it("a hole under 1 mm across keeps it linked, as a wall's that small isn't brought in; 1 mm comes in", () => {
    const tiny = slabOf(slabFile([{ at: [3000, 2000, -300], shape: box(0.3, 0.3) }]));
    expect(tiny.slab).toBeUndefined();
    expect(linkedReasons(tiny.plan)).toEqual(["an opening the file cuts through it is under 1 mm across, too small for a slab here to keep as a hole"]);
    const mm = slabOf(slabFile([{ at: [3000, 2000, -300], shape: box(1, 1) }]));
    expect(linkedReasons(mm.plan)).toEqual([]);
    expect(mm.holes).toHaveLength(1);
  });

  it("an opening a hatch fills keeps the slab linked, as before", () => {
    const { plan, slab } = slabOf(slabFile([{ at: [3000, 2000, -300], shape: box(1000, 1000), fill: true }]));
    expect(slab).toBeUndefined();
    expect(linkedReasons(plan)).toContain("the file cuts openings separately, and not all of them are openings with nothing in them, so importing the slab outline alone would fill them in");
  });

  it("two holes that overlap keep it linked", () => {
    const { plan, slab } = slabOf(slabFile([{ at: [3000, 2000, -300], shape: box(1000, 1000) }, { at: [3600, 2000, -300], shape: box(1000, 1000) }]));
    expect(slab).toBeUndefined();
    expect(linkedReasons(plan)).toEqual([expect.stringMatching(/overlap/)]);
  });

  it("an opening the slab's own outline also cuts is one hole, not two", () => {
    const holed = (f: IfcText) => {
      const outer = f.add("IFCPOLYLINE", `(${[[0, 0], [6000, 0], [6000, 4000], [0, 4000], [0, 0]].map(([x, y]) => `#${f.pt(x!, y!)}`).join(",")})`);
      const inner = f.add("IFCPOLYLINE", `(${[[2500, 1500], [3500, 1500], [3500, 2500], [2500, 2500], [2500, 1500]].map(([x, y]) => `#${f.pt(x!, y!)}`).join(",")})`);
      return f.body([f.extrude(f.add("IFCARBITRARYPROFILEDEFWITHVOIDS", `.AREA.,$,#${outer},(#${inner})`), 200)]);
    };
    const { plan, holes } = slabOf(slabFile([{ at: [3000, 2000, -300], shape: box(1000, 1000) }], { body: holed }));
    expect(linkedReasons(plan)).toEqual([]);
    expect(holes).toHaveLength(1);
  });

  it("a sloped slab with a hole stays linked, as before", () => {
    const sloped = (f: IfcText) => f.body([f.extrude(f.rect(6000, 4000, [3000, 2000]), 200, null, [0, 0.1, 1])]);
    const { plan, slab } = slabOf(slabFile([{ at: [3000, 2000, -300], shape: box(1000, 1000) }], { body: sloped }));
    expect(slab).toBeUndefined();
    expect(linkedReasons(plan)).toHaveLength(1);
  });
});

describe("a model wall with a doorless opening, through IFC and back", () => {
  const levels = [{ id: "L1", name: "Level 1", elevationMm: 0 }, { id: "L2", name: "Level 2", elevationMm: 4000 }];
  function model(): ModelState {
    const m = twoLevels("empty-openings-round-trip");
    m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 8000, y: 0 } }, size: { thicknessMm: 200, heightMm: 2800 } });
    m.ok({ type: "create_hosted", elementId: "d", kind: "opening", openingType: "door", hostId: "w", s: 1500, side: 1, mark: "D1", size: { widthMm: 900, heightMm: 2100 } });
    m.ok({ type: "create_hosted", elementId: "arch", kind: "opening", openingType: "opening", hostId: "w", s: 3500, side: 1, mark: "P1", size: { widthMm: 1200, heightMm: 2400 }, values: { "opening.sill_mm": 0 } });
    m.ok({ type: "create_hosted", elementId: "duct", kind: "opening", openingType: "opening", hostId: "w", s: 5200, side: 1, mark: "", size: { widthMm: 400, heightMm: 300 }, values: { "opening.sill_mm": 2200 } });
    m.ok({ type: "create_hosted", elementId: "cased", kind: "opening", openingType: "cased_opening", hostId: "w", s: 6800, side: 1, size: { widthMm: 1000, heightMm: 2100 }, values: { "opening.sill_mm": 0 } });
    m.ok({ type: "create_hosted", elementId: "win", kind: "opening", openingType: "window", hostId: "w", s: 6800, side: 1, mark: "W1", size: { widthMm: 600, heightMm: 300 }, values: { "opening.sill_mm": 2300 } });
    return m.head;
  }
  const openings = (m: ModelState) => Object.values(m.elements).filter((e): e is Opening => e.kind === "opening")
    .map((o) => [o.openingType, o.mark, o.offset, o.width, o.height, openingSillMm(o, m.elements), hole(m, o)] as const)
    .sort((a, b) => a[2] - b[2] || a[5] - b[5]);

  it("goes out as the opening element itself, with no solid box standing in the hole", () => {
    const { file } = exported(model());
    expect(ofType(file, "IFCBUILDINGELEMENTPROXY")).toEqual([]);
    expect(ofType(file, "IFCOPENINGELEMENT")).toHaveLength(5);
    expect(ofType(file, "IFCRELFILLSELEMENT")).toHaveLength(2);
    expect(ofType(file, "IFCRELVOIDSELEMENT")).toHaveLength(5);
    // Not contained in a storey: an opening element is in the building through what it voids.
    const contained = new Set(ofType(file, "IFCRELCONTAINEDINSPATIALSTRUCTURE").flatMap((c) => (c.args[4]?.kind === "list" ? c.args[4].items.flatMap((i) => (i.kind === "ref" ? [i.id] : [])) : [])));
    expect(ofType(file, "IFCOPENINGELEMENT").filter((o) => contained.has(o.id))).toEqual([]);
  });

  it("comes back as the same wall, openings, door and window; and goes out again the same", () => {
    const source = model();
    const first = exported(source);
    const plan = importIfc(first.text, { ...opts, model: hostModel(levels) });
    expect(linkedReasons(plan)).toEqual([]);
    const back = landImport(hostModel(levels), plan.records);
    expect(back.dropped).toEqual([]);
    expect(openings(back.model)).toEqual(openings(source));
    const wall = (m: ModelState) => Object.values(m.elements).filter((e) => e.kind === "wall").map((w) => w.kind === "wall" ? [w.start, w.end, w.thickness, w.height] : []);
    expect(wall(back.model)).toEqual(wall(source));
    const second = exported(back.model);
    const said = (file: typeof first.file) => ({
      entities: ["IFCWALL", "IFCDOOR", "IFCWINDOW", "IFCOPENINGELEMENT", "IFCRELVOIDSELEMENT", "IFCRELFILLSELEMENT", "IFCBUILDINGELEMENTPROXY"].map((t) => ofType(file, t).length),
      rectangles: ofType(file, "IFCRECTANGLEPROFILEDEF").map((e) => JSON.stringify([e.args[3], e.args[4]])).sort(),
      depths: ofType(file, "IFCEXTRUDEDAREASOLID").map((e) => JSON.stringify(e.args[3])).sort(),
      points: ofType(file, "IFCCARTESIANPOINT").map((e) => JSON.stringify(e.args[0])).sort(),
    });
    expect(said(second.file)).toEqual(said(first.file));
    const again = landImport(hostModel(levels), importIfc(second.text, { ...opts, model: hostModel(levels) }).records).model;
    expect(openings(again)).toEqual(openings(source));
  });
});
