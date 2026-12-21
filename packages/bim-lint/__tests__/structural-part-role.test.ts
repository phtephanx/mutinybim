/**
 * @jest-environment node
 *
 * A building frame drawn as parts (a supplier's frame brought in as part
 * types: columns, base plates, brace rods, all category `generic`) takes the
 * structure role in coordination once its parts are classed as structure.
 *
 * Fails before the fix: every part type that isn't equipment was a service
 * (`mep`), so a frame column standing in its wall, a base plate under it and
 * a rod bolted to it were each `clash-hard`, as a duct through a wall is.
 *
 * Still found: a duct through a structural part, a unit dropped through one,
 * a duct inside the structure clearance of one, and everything a `generic`
 * part that nobody classed as structure did before.
 */
import { asElementId, elementViewCategory, PART_CATEGORIES, withUpgradePolicy, type BimElement, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { LintEngine, lintEdit, type LintBlock } from "../src";
import { partBodyRole } from "../src/shapes";
import { config, engineFor, FT, IN, Model, SUPPLY } from "./fixtures";

/** A class of the structure discipline, as an add-on names one (`struct.<name>`); the kernel draws its elements under Structure. */
const STRUCTURE_CLASS = "struct.framing_part";
const WALL = 200;
const HEIGHT = 3000;
/** The frame line the column stands on, mm from the wall's start. */
const AT = 3000;
/** The rod's centre height: 9 ft, where the fixture's ducts run. */
const ROD_Z = 9 * FT;

function boxType(name: string, size: readonly [number, number, number], category: PartTypeDefinition["category"] = "generic"): PartTypeDefinition {
  return {
    familyName: name, typeName: "Test", category,
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
    // Stands on its insertion point.
    geometry: [{ kind: "box", center: [0, 0, size[2] / 2], size: [...size] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

const COLUMN = boxType("Frame column", [200, 200, HEIGHT]);
const BASE_PLATE = boxType("Base plate", [350, 350, 20]);
/** A rod 4 m long along its local x, 30 mm square. */
const ROD = boxType("Brace rod", [4000, 30, 30]);

/** One wall along x on Level 1, with a slab under it. */
function bay(): Model {
  const m = new Model();
  withUpgradePolicy(() => true, () => m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "lvl-1", size: { thicknessMm: WALL, heightMm: HEIGHT }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 10_000, y: 0 } } }));
  m.put({ version: 0, authoredRev: {}, id: asElementId("slab"), kind: "slab", outline: [{ x: -1000, y: -1000 }, { x: 11_000, y: -1000 }, { x: 11_000, y: 6000 }, { x: -1000, y: 6000 }], thickness: 150, partition: { level: "Level 1", zone: "Z1", discipline: "architecture" } } as BimElement);
  return m;
}

function place(m: Model, id: string, type: PartTypeDefinition, position: { x: number; y: number }, opts: { offsetMm?: number; rotationDeg?: number } = {}): string[] {
  return withUpgradePolicy(() => true, () => m.ok({ type: "place_part", partId: id, typeId: `type-${id}`, partType: type, levelId: "lvl-1", position, mark: id.toUpperCase(), ...opts }));
}

/** What `set_element_class` writes on a part: its explicit class. */
function classify(m: Model, ids: readonly string[], classId: string | null): string[] {
  for (const id of ids) {
    const el = m.head.elements[id];
    if (el?.kind !== "part") throw new Error(`${id} is not a part`);
    const { classId: _was, ...rest } = el;
    m.put((classId === null ? rest : { ...rest, classId }) as BimElement);
  }
  return [...ids];
}

/** The column in the wall, its base plate under it, and a rod from the column out into the room, through the wall. */
function frame(m: Model): void {
  place(m, "col", COLUMN, { x: AT, y: 0 });
  place(m, "plate", BASE_PLATE, { x: AT, y: 0 });
  // Turned to run along y: from 500 mm outside the wall to 3.5 m into the room.
  place(m, "rod", ROD, { x: AT, y: 1500 }, { offsetMm: ROD_Z - 15, rotationDeg: 90 });
}

const FRAME = ["col", "plate", "rod"];
const CLASH = /^clash-(hard|soft|self)$/;

function clashes(m: Model): string[] {
  return engineFor(m.head)
    .check({ config: config({ ruleset: "coordination" }) })
    .filter((f) => CLASH.test(f.rule))
    .map((f) => `${f.rule}: ${f.elementIds.join(" + ")}`)
    .sort();
}

/** The duct segment of a routed run. */
function segmentOf(m: Model, prefix: string): string {
  const seg = Object.values(m.head.elements).find((e) => e.kind === "run_segment" && e.id.startsWith(prefix));
  if (!seg) throw new Error(`no ${prefix} segment`);
  return seg.id;
}

describe("a part classed as structure takes the structure role in coordination", () => {
  it("control: an unclassified generic frame in a wall is reported as it always was", () => {
    const m = bay();
    frame(m);
    expect(clashes(m)).toEqual([
      "clash-hard: col + plate",
      "clash-hard: col + rod",
      "clash-hard: col + wall",
      "clash-hard: plate + wall",
      "clash-hard: rod + wall",
    ]);
  });

  it("a structural column, base plate and rod standing in a wall are no clash, and neither is frame against frame", () => {
    const m = bay();
    frame(m);
    classify(m, FRAME, STRUCTURE_CLASS);
    expect(clashes(m)).toEqual([]);
  });

  it("only the classed parts change: the rest of a generic frame still reports", () => {
    const m = bay();
    frame(m);
    classify(m, ["col"], STRUCTURE_CLASS);
    // The plate and the rod are still services to the check: against the wall, and now against the column as structure.
    expect(clashes(m)).toEqual([
      "clash-hard: col + plate",
      "clash-hard: col + rod",
      "clash-hard: plate + wall",
      "clash-hard: rod + wall",
    ]);
  });

  it("a duct through a structural rod is still a hard clash, reported from the duct", () => {
    const m = bay();
    frame(m);
    classify(m, FRAME, STRUCTURE_CLASS);
    // Along the wall 2 m into the room at 9 ft: across the rod.
    m.duct("sa", SUPPLY, [[5, 2000 / FT], [15, 2000 / FT]], 9);
    const duct = segmentOf(m, "sa");
    expect(clashes(m)).toEqual([`clash-hard: rod + ${duct}`]);
    const found = engineFor(m.head).check({ config: config({ ruleset: "coordination" }) }).find((f) => f.rule === "clash-hard");
    expect(found?.severity).toBe("error");
    // Worded from the duct: it is the service that has to move.
    expect(found?.message).toMatch(/^Supply Air 1 .* passes .* into ROD/);
    expect(found?.fix?.hint).toMatch(/^move or reroute Supply Air 1/);
  });

  it("control: the same duct through the same rod, unclassified, is the hard clash it was", () => {
    const m = bay();
    place(m, "rod", ROD, { x: AT, y: 2500 }, { offsetMm: ROD_Z - 15, rotationDeg: 90 });
    m.duct("sa", SUPPLY, [[5, 2000 / FT], [15, 2000 / FT]], 9);
    const duct = segmentOf(m, "sa");
    expect(clashes(m)).toEqual([`clash-hard: rod + ${duct}`]);
  });

  it("a unit dropped through a structural part is still a hard clash", () => {
    const m = bay();
    place(m, "purlin", ROD, { x: 6000, y: 3000 }, { offsetMm: 1000 });
    classify(m, ["purlin"], STRUCTURE_CLASS);
    place(m, "unit", boxType("Unit", [900, 900, 1500], "mechanical_equipment"), { x: 6000, y: 3000 });
    expect(clashes(m)).toEqual(["clash-hard: purlin + unit"]);
  });

  it("a duct beside a structural part is held to the structure clearance (2 in.), not the 1 in. between services", () => {
    const at = (classId: string | null) => {
      const m = bay();
      // A post in the room, clear of the wall; the 20 in. duct's near face 1.5 in. from it.
      place(m, "post", COLUMN, { x: 6000, y: 3000 });
      classify(m, ["post"], classId);
      const y = 3000 + 100 + 1.5 * IN + 10 * IN;
      m.duct("sa", SUPPLY, [[10, y / FT], [30, y / FT]], 5);
      return clashes(m);
    };
    expect(at(STRUCTURE_CLASS)).toEqual(["clash-soft: post + sa-s1"]);
    expect(at(null)).toEqual([]);
  });

  it("two structural parts that overlap are no services clash, whichever is read first", () => {
    const m = bay();
    place(m, "rod-a", ROD, { x: 6000, y: 3000 }, { offsetMm: 2000, rotationDeg: 45 });
    place(m, "rod-b", ROD, { x: 6000, y: 3000 }, { offsetMm: 2000, rotationDeg: -45 });
    expect(clashes(m)).toEqual(["clash-hard: rod-a + rod-b"]);
    classify(m, ["rod-a", "rod-b"], STRUCTURE_CLASS);
    expect(clashes(m)).toEqual([]);
  });

  it("clearing the class makes the part a service again", () => {
    const m = bay();
    place(m, "col", COLUMN, { x: AT, y: 0 });
    classify(m, ["col"], STRUCTURE_CLASS);
    expect(clashes(m)).toEqual([]);
    classify(m, ["col"], null);
    expect(clashes(m)).toEqual(["clash-hard: col + wall"]);
  });
});

describe("the role follows the kernel's view category, one rule", () => {
  const roleOf = (m: Model, id: string) => {
    const part = m.head.elements[id];
    const type = part?.kind === "part" ? m.head.elements[part.typeId] : undefined;
    if (part?.kind !== "part" || type?.kind !== "part_type") throw new Error(`${id} is not a placed part`);
    return { role: partBodyRole(m.head.elements, part, type), view: elementViewCategory(m.head.elements, part) };
  };

  it("structure exactly when the part draws under Structure; a class of another discipline changes nothing", () => {
    const m = bay();
    place(m, "col", COLUMN, { x: AT, y: 0 });
    // A generic part still clashes as before, but has no fixed Equipment view category.
    expect(roleOf(m, "col")).toEqual({ role: "mep", view: null });
    expect(clashes(m)).toEqual(["clash-hard: col + wall"]);
    classify(m, ["col"], STRUCTURE_CLASS);
    expect(roleOf(m, "col")).toEqual({ role: "structure", view: "structure" });
    // A site class on a part (a manhole, a bollard) is not structure.
    classify(m, ["col"], "civil.manhole");
    expect(roleOf(m, "col").role).toBe("mep");
    expect(clashes(m)).toEqual(["clash-hard: col + wall"]);
  });

  it("no part category is structure by itself, and equipment categories stay equipment", () => {
    const m = bay();
    for (const [i, category] of PART_CATEGORIES.entries()) {
      place(m, `p-${category}`, boxType(`Part ${category}`, [200, 200, 200], category), { x: 1000 + i * 800, y: 3000 });
      const equipment = category === "mechanical_equipment" || category === "electrical_equipment" || category === "plumbing_fixture";
      const { role, view } = roleOf(m, `p-${category}`);
      expect([category, role]).toEqual([category, equipment ? "equipment" : "mep"]);
      if (category === "mechanical_equipment") expect(view).toBe("equipment");
    }
  });

  it("a type whose stored category is a structure class (a newer peer's) is structure too", () => {
    const m = bay();
    place(m, "col", COLUMN, { x: AT, y: 0 });
    const type = m.head.elements["type-col"];
    if (type?.kind !== "part_type") throw new Error("no type");
    // Readers keep a stored category they don't know (`readPartCategory`); writers never produce one.
    m.put({ ...type, definition: { ...type.definition, category: "struct.connection_plate" } } as unknown as BimElement);
    expect(roleOf(m, "col")).toEqual({ role: "structure", view: "structure" });
    expect(clashes(m)).toEqual([]);
  });
});

describe("edit feedback (lintEdit) with structural parts", () => {
  function edit(engine: LintEngine, m: Model, apply: () => string[]): LintBlock {
    const before = m.head;
    const changed = apply();
    const block = lintEdit(engine, { before, after: m.head, changedIds: changed, options: { config: config({ ruleset: "coordination" }) }, budgetMs: Number.POSITIVE_INFINITY });
    expect(block.status).toBe("ok");
    return block;
  }

  it("classing a frame in a wall as structure resolves its clashes; clearing the class brings them back", () => {
    const m = bay();
    frame(m);
    const engine = new LintEngine();
    engine.build(m.head, []);
    const classed = edit(engine, m, () => classify(m, FRAME, STRUCTURE_CLASS));
    expect(classed.new.filter((f) => CLASH.test(f.rule))).toEqual([]);
    expect(classed.resolved.filter((r) => r.startsWith("clash-hard:")).sort()).toEqual([
      "clash-hard:col|plate",
      "clash-hard:col|rod",
      "clash-hard:col|wall",
      "clash-hard:plate|wall",
      "clash-hard:rod|wall",
    ]);
    const cleared = edit(engine, m, () => classify(m, ["col"], null));
    expect(cleared.new.filter((f) => f.rule === "clash-hard").map((f) => f.ids.join("|")).sort()).toEqual(["col|plate", "col|rod", "col|wall"]);
  });

  it("moving a structural part into a duct is reported on that edit, and moving it out resolves it", () => {
    const m = bay();
    place(m, "rod", ROD, { x: AT, y: 1500 }, { offsetMm: 1000, rotationDeg: 90 });
    classify(m, ["rod"], STRUCTURE_CLASS);
    m.duct("sa", SUPPLY, [[5, 2000 / FT], [15, 2000 / FT]], 9);
    const duct = segmentOf(m, "sa");
    const engine = new LintEngine();
    engine.build(m.head, []);
    expect(clashes(m)).toEqual([]);
    // Raised into the duct: the rod starts no pair of its own, so the duct beside it has to speak.
    const raised = edit(engine, m, () => m.ok({ type: "move_elements", ids: ["rod"], delta: { x: 0, y: 0 }, dzMm: ROD_Z - 15 - 1000 }));
    expect(raised.new.filter((f) => f.rule === "clash-hard").map((f) => f.ids)).toEqual([["rod", duct]]);
    expect(raised.new.find((f) => f.rule === "clash-hard")?.msg).toMatch(/^Supply Air 1 .* passes .* into ROD/);
    const lowered = edit(engine, m, () => m.ok({ type: "move_elements", ids: ["rod"], delta: { x: 0, y: 0 }, dzMm: 1000 - (ROD_Z - 15) }));
    expect(lowered.resolved.filter((r) => r.startsWith("clash-hard:"))).toEqual([`clash-hard:rod|${duct}`]);
  });

  it("classing a part a duct runs through hands the clash to the duct: still one open error", () => {
    const m = bay();
    place(m, "rod", ROD, { x: AT, y: 1500 }, { offsetMm: ROD_Z - 15, rotationDeg: 90 });
    m.duct("sa", SUPPLY, [[5, 2000 / FT], [15, 2000 / FT]], 9);
    const duct = segmentOf(m, "sa");
    const engine = new LintEngine();
    engine.build(m.head, []);
    edit(engine, m, () => classify(m, ["rod"], STRUCTURE_CLASS));
    expect(clashes(m)).toEqual([`clash-hard: rod + ${duct}`]);
    expect(engine.check({ config: config({ ruleset: "coordination" }) }).filter((f) => f.rule === "clash-hard")).toHaveLength(1);
  });
});
