/**
 * @jest-environment node
 *
 * A wall, slab or roof that converts to a native element keeps the material layer build-up its file gives it
 * (`IfcMaterialLayerSetUsage` over an `IfcMaterialLayerSet`): each layer's material name, thickness and order, and
 * which face the first layer is on. Layers that don't fit the element's body are left off with a note, and the
 * element converts as it did. A native export writes the layers back, and export, import, export keeps them.
 * Synthetic STEP only.
 *
 * Fails before this change: the wall converted with no layer set, so its build-up was lost.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, keptSetsCurrent, keptSetsOf, landImport, layerSetIn, layerToleranceMm, materialIn, type BimElement, type ModelState, type ParamValue } from "@permitzip/bim-kernel";
import { exportIfc, importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

beforeAll(() => installFirstPartyAddOns());

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Layers", disciplines: ["architecture"] };

/** A layer set written into `f`: each layer's material (null: an unnamed one), thickness and optional IFC4 category. */
function layerSet(f: IfcText, name: string | null, layers: readonly (readonly [string | null, number, string?])[], materials = new Map<string, number>()): number {
  const ids = layers.map(([m, t, category]) => {
    const key = m ?? `unnamed-${materials.size}`;
    const material = materials.get(key) ?? f.add("IFCMATERIAL", `'${m ?? ""}',$,$`);
    materials.set(key, material);
    return f.add("IFCMATERIALLAYER", `#${material},${t},.F.,$,$,${category ? `'${category}'` : "$"},$`);
  });
  return f.add("IFCMATERIALLAYERSET", `(${ids.map((i) => `#${i}`).join(",")}),${name === null ? "$" : `'${name}'`},$`);
}

function usage(f: IfcText, set: number, direction: string, sense: "POSITIVE" | "NEGATIVE", offset: number): number {
  return f.add("IFCMATERIALLAYERSETUSAGE", `#${set},.${direction}.,.${sense}.,${offset},$`);
}

function associate(f: IfcText, material: number, ...objects: number[]): void {
  f.add("IFCRELASSOCIATESMATERIAL", `${f.guid()},$,$,$,(${objects.map((o) => `#${o}`).join(",")}),#${material}`);
}

const valueOf = (el: BimElement | undefined, key: string): ParamValue | undefined =>
  el && "values" in el ? (el.values as Readonly<Record<string, ParamValue>> | undefined)?.[key] : undefined;

/** An element's layers as (material name, thickness), exterior or top first; null when it names no layer set. */
function layersOf(records: readonly BimElement[], el: BimElement | undefined, model: ModelState = opts.model) {
  const elements = { ...model.elements, ...Object.fromEntries(records.map((r) => [r.id, r])) };
  const set = layerSetIn(elements, valueOf(el, "material.layer_set"));
  if (!set) return null;
  return set.layers.map((l) => [materialIn(elements, l.materialId)?.name ?? l.materialId, l.thicknessMm]);
}

/** A catalog record's entry. */
const entryOf = (r: BimElement | undefined) => (r as unknown as { entry?: { type: string; id: string; name: string } } | undefined)?.entry;
const kinds = (records: readonly BimElement[], entry: string) =>
  records.filter((r) => r.kind === "service_catalog" && entryOf(r)?.type === entry);

/** A wall from `start` along +x turned `angleDeg`, its body `thickness` thick and its line `bodyAt` from the body's middle. */
function wallAt(f: IfcText, name: string, start: readonly [number, number], length: number, thickness: number, angleDeg = 0, bodyAt = 0): number {
  const a = (angleDeg * Math.PI) / 180;
  const shape = f.body([f.extrude(f.rect(length, thickness, [length / 2, bodyAt]), 2700)]);
  return f.product("Level 1", "IFCWALL", name, [start[0], start[1], 0], shape, ".STANDARD.", { axis: [Math.cos(a), Math.sin(a), 0] });
}

const BRICK_WALL: readonly (readonly [string, number])[] = [["Brick", 100], ["Mineral wool", 50], ["Gypsum board", 50]];
const LIST = [["Brick", 100], ["Mineral wool", 50], ["Gypsum Board", 50]];

function plan(f: IfcText, model = opts.model) {
  return importIfc(f.text(), { ...opts, model });
}

describe("material layers on a converted wall", () => {
  it("a wall with three layers keeps them, in order, with the face the first is on", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // 3000 long along +x, 200 thick centred on its line: brick 100, insulation 50, gypsum 50 from the -y face.
    const wall = f.wall("Level 1", "Brick cavity wall", [0, 0], 3000, 200, 2700);
    associate(f, usage(f, layerSet(f, "Brick 100 + Ins 50 + Gyp 50", BRICK_WALL), "AXIS2", "POSITIVE", -100), wall);
    const p = plan(f);
    const [w] = p.records.filter((r) => r.kind === "wall");
    // "Gypsum board" is an add-on's material by that name (any case): the wall names that one, not a copy.
    expect(layersOf(p.records, w)).toEqual(LIST);
    // Its line runs +x, so its left is +y: the brick, on the -y face, is on its right.
    expect(valueOf(w, "material.exterior_side")).toBe("right");
    expect(w).toMatchObject({ thickness: 200 });
    const [set] = kinds(p.records, "material_layer_set");
    expect(set).toMatchObject({ entry: { name: "Brick 100 + Ins 50 + Gyp 50" } });
    // The records land: the set and its new materials ahead of the wall.
    expect(landImport(opts.model, p.records).dropped).toEqual([]);
  });

  it("sense reversed: the first layer on the other face", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = f.wall("Level 1", "W", [0, 0], 3000, 200, 2700);
    associate(f, usage(f, layerSet(f, null, BRICK_WALL), "AXIS2", "NEGATIVE", 100), wall);
    const [w] = plan(f).records.filter((r) => r.kind === "wall");
    expect(valueOf(w, "material.exterior_side")).toBe("left");
  });

  it("a wall turned 180 and 25 degrees: the side follows the wall's own line", () => {
    for (const angle of [180, 25]) {
      const f = IfcText.start();
      f.storey("Level 1", 0);
      const wall = wallAt(f, "W", [5000, 5000], 3000, 200, angle);
      associate(f, usage(f, layerSet(f, null, BRICK_WALL), "AXIS2", "POSITIVE", -100), wall);
      const p = plan(f);
      const [w] = p.records.filter((r) => r.kind === "wall");
      if (w?.kind !== "wall") throw new Error("no wall");
      // The brick is on the file's -y face; say where that is from the native wall's own start and end.
      const a = (angle * Math.PI) / 180;
      const brickFace = { x: 5000 + Math.sin(a) * 100, y: 5000 - Math.cos(a) * 100 };
      const dx = w.end.x - w.start.x;
      const dy = w.end.y - w.start.y;
      const leftOfLine = -dy * (brickFace.x - w.start.x) + dx * (brickFace.y - w.start.y) > 0;
      expect(valueOf(w, "material.exterior_side")).toBe(leftOfLine ? "left" : "right");
      expect(layersOf(p.records, w)).toEqual(LIST);
    }
  });

  it("an offset from the reference line: kept where the body is there, left off where the file puts the layers beside it", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // The body runs from y = -50 to 150 about the file's line: the layers start 50 below it.
    const fits = wallAt(f, "Offset wall", [0, 0], 3000, 200, 0, 50);
    associate(f, usage(f, layerSet(f, null, BRICK_WALL), "AXIS2", "POSITIVE", -50), fits);
    // A centred body whose usage starts the layers at the line: they'd run 100 past one face.
    const beside = wallAt(f, "Beside wall", [0, 4000], 3000, 200);
    associate(f, usage(f, layerSet(f, null, BRICK_WALL), "AXIS2", "POSITIVE", 0), beside);
    const p = plan(f);
    const [a, b] = p.records.filter((r) => r.kind === "wall");
    expect(layersOf(p.records, a)).toEqual(LIST);
    expect(valueOf(a, "material.exterior_side")).toBe("right");
    expect(b).toBeDefined();
    expect(valueOf(b, "material.layer_set")).toBeUndefined();
    expect(p.report.notes).toContain("Material layers left off 1 wall: the layers don't lie where the element's body is (the file's offset puts them beside it); each came in without them");
  });

  it("layers that add up within 10 mm (or 2 %) of the wall are kept; just outside, left off with a note", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const cases: readonly [number, number][] = [[200, 209.9], [200, 210.5], [1000, 1019.5], [1000, 1020.5], [1300, 1290]];
    cases.forEach(([thickness, sum], i) => {
      const wall = wallAt(f, `W${i}`, [0, i * 3000], 3000, thickness);
      // Built from the -y face: the outer layer is what makes up the difference.
      associate(f, usage(f, layerSet(f, null, [["Brick", sum - 100], ["Gypsum board", 100]]), "AXIS2", "POSITIVE", -thickness / 2), wall);
    });
    const p = plan(f);
    const walls = p.records.filter((r) => r.kind === "wall");
    expect(walls.map((w) => valueOf(w, "material.layer_set") !== undefined)).toEqual([true, false, true, false, true]);
    expect(p.report.notes).toContain("Material layers left off 2 walls: the layers add up to a different thickness than the element is (by more than 0.394\", or 2 % of a thicker one); each came in without them");
    // The tolerance in the model's own units: a metric model reads it in millimetres.
    const metric = plan(f, { ...opts.model, settings: { ...opts.model.settings, unitSystem: "metric" } });
    expect(metric.report.notes).toContain("Material layers left off 2 walls: the layers add up to a different thickness than the element is (by more than 10 mm, or 2 % of a thicker one); each came in without them");
    // The wall keeps its drawn thickness; the layers keep the file's.
    expect(walls[0]).toMatchObject({ thickness: 200 });
    expect(layersOf(p.records, walls[0])).toEqual([["Brick", 109.9], ["Gypsum Board", 100]]);
  });

  it("a 0 mm layer is kept in its place; a set of only 0 mm layers is left off", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = wallAt(f, "Membrane wall", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, null, [["Brick", 150], ["Vapour retarder", 0], ["Gypsum board", 50]]), "AXIS2", "POSITIVE", -100), wall);
    const thin = wallAt(f, "Thin", [0, 4000], 3000, 5);
    associate(f, usage(f, layerSet(f, null, [["Vapour retarder", 0]]), "AXIS2", "POSITIVE", -2.5), thin);
    const p = plan(f);
    const [w, t] = p.records.filter((r) => r.kind === "wall");
    expect(layersOf(p.records, w)).toEqual([["Brick", 150], ["Vapour retarder", 0], ["Gypsum Board", 50]]);
    expect(valueOf(t, "material.layer_set")).toBeUndefined();
    expect(p.report.notes).toContain("Material layers left off 1 wall: every layer is 0 mm thick; each came in without them");
  });

  it("one layer set shared by many walls: one native set and one material each, named by every wall", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const set = layerSet(f, "Shared", BRICK_WALL);
    const u = usage(f, set, "AXIS2", "POSITIVE", -100);
    const walls = Array.from({ length: 12 }, (_, i) => wallAt(f, `W${i}`, [0, i * 1000], 3000, 200));
    associate(f, u, ...walls);
    const p = plan(f);
    const sets = kinds(p.records, "material_layer_set");
    expect(sets).toHaveLength(1);
    // Brick and mineral wool are new; gypsum board is the add-on's.
    expect(kinds(p.records, "material")).toHaveLength(2);
    const ids = new Set(p.records.filter((r) => r.kind === "wall").map((w) => valueOf(w, "material.layer_set")));
    expect(ids).toEqual(new Set([entryOf(sets[0])?.id]));
  });

  it("a slab built up from its underside comes in top layer first; its materials are the walls' too", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const materials = new Map<string, number>();
    const wall = wallAt(f, "W", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, null, BRICK_WALL, materials), "AXIS2", "POSITIVE", -100), wall);
    // A slab 250 thick whose top is at its storey: concrete 200 at the bottom, brick 50 on top.
    const slabShape = f.body([f.extrude(f.rect(4000, 4000, [2000, 2000]), 250)]);
    const slab = f.product("Level 1", "IFCSLAB", "Floor", [0, 0, -250], slabShape, ".FLOOR.");
    associate(f, usage(f, layerSet(f, "Floor build-up", [["Concrete C30", 200, "LoadBearing"], ["Brick", 50]], materials), "AXIS3", "POSITIVE", 0), slab);
    const p = plan(f);
    const [s] = p.records.filter((r) => r.kind === "slab");
    expect(layersOf(p.records, s)).toEqual([["Brick", 50], ["Concrete C30", 200]]);
    expect(valueOf(s, "material.exterior_side")).toBeUndefined();
    const set = layerSetIn(Object.fromEntries(p.records.map((r) => [r.id, r])), valueOf(s, "material.layer_set"));
    expect(set?.layers.map((l) => l.function)).toEqual([undefined, "structure"]);
    // "Brick" is one material across the wall's set and the slab's.
    expect(kinds(p.records, "material").map((m) => entryOf(m)?.name).sort()).toEqual(["Brick", "Concrete C30", "Mineral wool"]);
  });

  it("a material with no name: its own unnamed material, one per material in the file", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = wallAt(f, "W", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, null, [[null, 100], [null, 100]]), "AXIS2", "POSITIVE", -100), wall);
    const p = plan(f);
    expect(layersOf(p.records, p.records.find((r) => r.kind === "wall"))).toEqual([["Unnamed material", 100], ["Unnamed material", 100]]);
    expect(kinds(p.records, "material")).toHaveLength(2);
  });

  it("a type's layer set: used with the occurrence's usage; given with no usage at all, left off with a note", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const set = layerSet(f, "Typed", BRICK_WALL);
    const typed = f.add("IFCWALLTYPE", `${f.guid()},$,'Brick 200',$,$,$,$,$,$,.STANDARD.`);
    associate(f, set, typed);
    const withUsage = wallAt(f, "A", [0, 0], 3000, 200);
    const without = wallAt(f, "B", [0, 4000], 3000, 200);
    f.add("IFCRELDEFINESBYTYPE", `${f.guid()},$,$,$,(#${withUsage},#${without}),#${typed}`);
    associate(f, usage(f, set, "AXIS2", "NEGATIVE", 100), withUsage);
    const p = plan(f);
    const [a, b] = p.records.filter((r) => r.kind === "wall");
    expect(layersOf(p.records, a)).toEqual(LIST);
    expect(valueOf(a, "material.exterior_side")).toBe("left");
    expect(valueOf(b, "material.layer_set")).toBeUndefined();
    expect(p.report.notes).toContain("Material layers left off 1 wall: the file gives the layers without saying which way they run (no IfcMaterialLayerSetUsage), so which face each is on is unknown; each came in without them");
  });

  it("a slab whose axis is a hair off plumb keeps its layers", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const slabShape = f.body([f.extrude(f.rect(4000, 4000, [2000, 2000]), 250)]);
    const slab = f.product("Level 1", "IFCSLAB", "Floor", [0, 0, -250], slabShape, ".FLOOR.", { z: [0.0000012, 0, 1] });
    associate(f, usage(f, layerSet(f, "Floor", [["Concrete C30", 200], ["Screed", 50]]), "AXIS3", "POSITIVE", 0), slab);
    const p = plan(f);
    expect(layersOf(p.records, p.records.find((r) => r.kind === "slab"))).toEqual([["Screed", 50], ["Concrete C30", 200]]);
  });

  it("a layer with a negative thickness: the set can't be read, so it is left off with a note", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = wallAt(f, "W", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, "Bad", [["Brick", 250], ["Mineral wool", -50]]), "AXIS2", "POSITIVE", -100), wall);
    const p = plan(f);
    expect(valueOf(p.records.find((r) => r.kind === "wall"), "material.layer_set")).toBeUndefined();
    expect(p.report.notes).toContain("Material layers left off 1 wall: the file's layer set can't be read; each came in without them");
  });

  it("a slab whose layers run down from its reference plane (AXIS3 NEGATIVE, offset +their total) keeps them; other offsets beside it are left off", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const FLOOR: readonly (readonly [string, number])[] = [["Screed", 50], ["Concrete C30", 200]];
    // Placed at z 0, its body 250 thick under that plane (z -250 to 0), its layers written from the plane down.
    const slabUnder = (name: string, x: number, bodyBelow: number) =>
      f.product("Level 1", "IFCSLAB", name, [x, 0, 0], f.body([f.extrude(f.rect(4000, 4000, [2000, 2000]), 250, f.axis3([0, 0, -bodyBelow]))]), ".FLOOR.");
    const fits = slabUnder("Fits", 0, 250);
    associate(f, usage(f, layerSet(f, "Floor", FLOOR), "AXIS3", "NEGATIVE", 250), fits);
    // The same offset, but the body two thicknesses down: the layers fill no part of it.
    const tooLow = slabUnder("TooLow", 5000, 500);
    associate(f, usage(f, layerSet(f, "Floor", FLOOR), "AXIS3", "NEGATIVE", 250), tooLow);
    // The body under the plane, but an offset that is not the layers' total.
    const otherOffset = slabUnder("OtherOffset", 10_000, 250);
    associate(f, usage(f, layerSet(f, "Floor", FLOOR), "AXIS3", "NEGATIVE", 100), otherOffset);
    const p = plan(f);
    const [a, b, c] = p.records.filter((r) => r.kind === "slab");
    expect(layersOf(p.records, a)).toEqual([["Screed", 50], ["Concrete C30", 200]]);
    expect(valueOf(b, "material.layer_set")).toBeUndefined();
    expect(valueOf(c, "material.layer_set")).toBeUndefined();
    expect(p.report.notes).toContain("Material layers left off 2 slabs: the layers don't lie where the element's body is (the file's offset puts them beside it); each came in without them");
  });

  it("40 layers, as many as a layer set holds, are kept; 41 are left off with a note", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const forty = wallAt(f, "Forty", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, "Forty", Array.from({ length: 40 }, (_, i) => [`M${i}`, 5] as const)), "AXIS2", "POSITIVE", -100), forty);
    const fortyOne = wallAt(f, "FortyOne", [0, 4000], 3000, 205);
    associate(f, usage(f, layerSet(f, "FortyOne", Array.from({ length: 41 }, (_, i) => [`M${i}`, 5] as const)), "AXIS2", "POSITIVE", -102.5), fortyOne);
    const p = plan(f);
    const [a, b] = p.records.filter((r) => r.kind === "wall");
    expect(layersOf(p.records, a)).toHaveLength(40);
    expect(valueOf(b, "material.layer_set")).toBeUndefined();
    expect(p.report.notes).toContain("Material layers left off 1 wall: the file gives more than the 40 layers a layer set holds; each came in without them");
  });

  it("layers that run along the wall, not across it: left off", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = wallAt(f, "W", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, null, BRICK_WALL), "AXIS1", "POSITIVE", 0), wall);
    const p = plan(f);
    expect(valueOf(p.records.find((r) => r.kind === "wall"), "material.layer_set")).toBeUndefined();
    expect(p.report.notes).toContain("Material layers left off 1 wall: the layers don't run straight across the wall; each came in without them");
  });

  it("an IFC2X3 file: the same layers", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const shape = f.body([f.extrude(f.rect(3000, 200, [1500, 0]), 2700)]);
    const wall = f.product("Level 1", "IFCWALLSTANDARDCASE", "Old wall", [0, 0, 0], shape);
    const ids = BRICK_WALL.map(([m, t]) => f.add("IFCMATERIALLAYER", `#${f.add("IFCMATERIAL", `'${m}'`)},${t},.F.`));
    const set = f.add("IFCMATERIALLAYERSET", `(${ids.map((i) => `#${i}`).join(",")}),'Old set'`);
    associate(f, f.add("IFCMATERIALLAYERSETUSAGE", `#${set},.AXIS2.,.POSITIVE.,-100.`), wall);
    const text = f.text().replace("FILE_SCHEMA(('IFC4'));", "FILE_SCHEMA(('IFC2X3'));");
    const p = importIfc(text, opts);
    const w = p.records.find((r) => r.kind === "wall");
    expect(layersOf(p.records, w)).toEqual(LIST);
    expect(valueOf(w, "material.exterior_side")).toBe("right");
  });

  it("layers equal to a layer set the model has: the wall names that one", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = wallAt(f, "W", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, "Another name", [["Brick", 100], ["Gypsum board", 100]]), "AXIS2", "POSITIVE", -100), wall);
    // The host model already has a Brick material and a set of it 100 and the add-on's gypsum board 100.
    const host = hostModel();
    const elements: Record<string, BimElement> = { ...host.elements };
    const record = (id: string, entry: object) => ({ id, version: 0, authoredRev: {}, partition: { level: "*", zone: "*", discipline: "architecture" }, kind: "service_catalog", trade: "general", entry }) as unknown as BimElement;
    elements["etype:material:project.brick_red"] = record("etype:material:project.brick_red", { type: "material", id: "project.brick_red", name: "Brick", color: "#aa3311" });
    elements["etype:layer_set:project.brick_wall"] = record("etype:layer_set:project.brick_wall", { type: "material_layer_set", id: "project.brick_wall", name: "Brick wall", layers: [{ materialId: "project.brick_red", thicknessMm: 100 }, { materialId: "architecture.gypsum_partition", thicknessMm: 100 }] });
    const model = { ...host, elements };
    const p = plan(f, model);
    expect(valueOf(p.records.find((r) => r.kind === "wall"), "material.layer_set")).toBe("project.brick_wall");
    expect(kinds(p.records, "material_layer_set")).toEqual([]);
    expect(kinds(p.records, "material")).toEqual([]);

    // Matching dimensions alone cannot replace a function supplied by the file.
    const other = IfcText.start();
    other.storey("Level 1", 0);
    const hostWall = wallAt(other, "W", [0, 0], 3000, 200);
    const finish = layerSet(other, "Finish", [["Brick", 100, "Finish"], ["Gypsum board", 100]]);
    associate(other, usage(other, finish, "AXIS2", "POSITIVE", -100), hostWall);
    expect(kinds(plan(other, model).records, "material_layer_set")).toMatchObject([
      { entry: { layers: [{ function: "finish" }, { thicknessMm: 100 }] } },
    ]);
  });

  it("a flat roof keeps its layers, top first", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const shape = f.body([f.extrude(f.rect(6000, 4000, [3000, 2000]), 300)]);
    const roof = f.product("Level 1", "IFCROOF", "Flat roof", [0, 0, 2700], shape, ".FLAT_ROOF.");
    associate(f, usage(f, layerSet(f, "Roof", [["Membrane", 5], ["Insulation board", 145, "Insulation"], ["Concrete C30", 150, "LoadBearing"]]), "AXIS3", "NEGATIVE", 300), roof);
    const p = plan(f);
    const r = p.records.find((x) => (x.kind as string) === "architecture.roof");
    expect(r).toBeDefined();
    expect(layersOf(p.records, r)).toEqual([["Membrane", 5], ["Insulation board", 145], ["Concrete C30", 150]]);
  });
});

describe("export, import, export", () => {
  const empty = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const PROJECT = { id: "6c1f0a52-7d3e-4b89-9a60-1e2d3c4b5a6a", name: "Synthetic layers" };
  const READ = { sourceId: "rt", label: "Round trip", disciplines: ["architecture"] };
  const layerLines = (text: string) => text.split("\n").filter((l) => /IFCMATERIALLAYER|IFCMATERIAL\(/.test(l)).map((l) => l.replace(/^#\d+=/, "").replace(/#\d+/g, "#"));

  it("keeps each layer's material, thickness, order and category, and the wall's side", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = wallAt(f, "W", [0, 0], 3000, 200, 30);
    associate(f, usage(f, layerSet(f, "Cavity", [["Brick", 100, "Finish"], ["Mineral wool", 50, "Insulation"], ["Gypsum board", 50]]), "AXIS2", "NEGATIVE", 100), wall);
    const slabShape = f.body([f.extrude(f.rect(4000, 4000, [2000, 2000]), 250)]);
    const slab = f.product("Level 1", "IFCSLAB", "Floor", [0, 0, -250], slabShape, ".FLOOR.");
    associate(f, usage(f, layerSet(f, "Floor", [["Concrete C30", 200, "LoadBearing"], ["Screed", 50]]), "AXIS3", "POSITIVE", 0), slab);
    const first = plan(f);
    const landed = landImport(opts.model, first.records).model;
    const out1 = exportIfc({ model: landed, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    expect(out1.text).toMatch(/IFCMATERIALLAYERSETUSAGE\(#\d+,\.AXIS2\.,\.(POSITIVE|NEGATIVE)\.,/);
    expect(out1.report.warnings.filter((w) => w.includes("Material layers"))).toEqual([]);
    const back = importIfc(out1.text, { model: empty(), referenceId: "ref", sourceKey: "rt", ...READ });
    const after = landImport(empty(), back.records).model;
    const wallOf = (m: ModelState) => Object.values(m.elements).find((e) => e.kind === "wall");
    const slabOf = (m: ModelState) => Object.values(m.elements).find((e) => e.kind === "slab");
    const names = (m: ModelState, el: BimElement | undefined) => layersOf([], el, m);
    expect(names(after, wallOf(after))).toEqual(names(landed, wallOf(landed)));
    expect(names(after, slabOf(after))).toEqual([["Screed", 50], ["Concrete C30", 200]]);
    expect(valueOf(wallOf(after), "material.exterior_side")).toBe(valueOf(wallOf(landed), "material.exterior_side"));
    const fns = (m: ModelState, el: BimElement | undefined) => layerSetIn(m.elements, valueOf(el, "material.layer_set"))?.layers.map((l) => l.function ?? null);
    expect(fns(after, wallOf(after))).toEqual(["finish", "insulation", null]);
    expect(fns(after, slabOf(after))).toEqual([null, "structure"]);
    const out2 = exportIfc({ model: after, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    expect(layerLines(out2.text)).toEqual(layerLines(out1.text));
  });

  it("preserves distinct functions on equal layers and reuses only the matching set", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const categories = ["LoadBearing", "Finish", "Insulation", "Finish"];
    categories.forEach((category, i) => {
      const wall = wallAt(f, "W" + i, [0, i * 4000], 3000, 200);
      const set = layerSet(f, "Concrete", [["My concrete", 200, category]]);
      associate(f, usage(f, set, "AXIS2", "POSITIVE", -100), wall);
    });
    const first = landImport(opts.model, plan(f).records).model;
    const functions = (m: ModelState) => Object.values(m.elements).filter((e) => e.kind === "wall")
      .map((w) => layerSetIn(m.elements, valueOf(w, "material.layer_set"))?.layers[0]?.function).sort();
    const expected = ["finish", "finish", "insulation", "structure"];
    expect(functions(first)).toEqual(expected);
    expect(kinds(Object.values(first.elements), "material_layer_set")).toHaveLength(3);
    const out = exportIfc({ model: first, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    const back = importIfc(out.text, { model: empty(), referenceId: "ref", sourceKey: "rt", ...READ });
    expect(functions(landImport(empty(), back.records).model)).toEqual(expected);
  });

  it("a wall made thicker after import: the script read and the exporter both say its layers no longer fit", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = wallAt(f, "W", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, "Cavity", BRICK_WALL), "AXIS2", "POSITIVE", -100), wall);
    const landed = landImport(opts.model, plan(f).records).model;
    const w = Object.values(landed.elements).find((e) => e.kind === "wall");
    if (w?.kind !== "wall") throw new Error("no wall");
    // 211 is just over 200 + 10 mm; 210 is just within, and still writes its usage.
    const at = (thickness: number) => exportIfc({ model: { ...landed, elements: { ...landed.elements, [w.id]: { ...w, thickness } } }, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    expect(at(210).text).toContain("IFCMATERIALLAYERSETUSAGE");
    const out = at(211);
    expect(out.text).not.toContain("IFCMATERIALLAYERSETUSAGE");
    expect(out.report.warnings).toContain("Material layers of 1 wall, slabs or roofs from an IFC file are in this one without saying which face each layer is on (1 has layers that don't add up to its thickness), so they read back without their layers.");
    expect(layerToleranceMm(200)).toBe(10);
  });

  it("a wall with kept property and quantity sets and a layer set keeps both, through export, import and export", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = wallAt(f, "W", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, "Cavity", BRICK_WALL), "AXIS2", "POSITIVE", -100), wall);
    const fire = f.add("IFCPROPERTYSINGLEVALUE", "'FireRating',$,IFCLABEL('2 HR'),$");
    const finish = f.add("IFCPROPERTYSINGLEVALUE", "'Finish',$,IFCLABEL('Painted'),$");
    const pset = f.add("IFCPROPERTYSET", `${f.guid()},$,'Pset_Survey',$,(#${fire},#${finish})`);
    const length = f.add("IFCQUANTITYLENGTH", "'Length',$,$,3000.,$");
    const qto = f.add("IFCELEMENTQUANTITY", `${f.guid()},$,'Qto_WallBaseQuantities',$,$,(#${length})`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${pset}`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${qto}`);
    const landed = landImport(opts.model, plan(f).records).model;
    const w = Object.values(landed.elements).find((e) => e.kind === "wall");
    if (!w) throw new Error("no wall");
    const setNames = (el: BimElement, m: ModelState) => keptSetsOf(el, m.elements).map((k) => k.name).sort();
    expect(layersOf([], w, landed)).toEqual(LIST);
    expect(setNames(w, landed)).toEqual(["Pset_Survey", "Qto_WallBaseQuantities"]);
    // The layer values the planner adds are part of the element as it landed: its kept sets are current.
    expect(keptSetsCurrent(w, landed.elements)).toBe(true);
    const out1 = exportIfc({ model: landed, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    expect(out1.text).toContain("IFCMATERIALLAYERSETUSAGE");
    expect(out1.text).toContain("'Qto_WallBaseQuantities'");
    const after = landImport(empty(), importIfc(out1.text, { model: empty(), referenceId: "ref", sourceKey: "rt", ...READ }).records).model;
    const w2 = Object.values(after.elements).find((e) => e.kind === "wall");
    if (!w2) throw new Error("no wall back");
    expect(layersOf([], w2, after)).toEqual(LIST);
    expect(setNames(w2, after)).toEqual(expect.arrayContaining(["Pset_Survey", "Qto_WallBaseQuantities"]));
    expect(keptSetsCurrent(w2, after.elements)).toBe(true);
    const out2 = exportIfc({ model: after, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    expect(layerLines(out2.text)).toEqual(layerLines(out1.text));
    expect(out2.text).toContain("'Pset_Survey'");
    expect(out2.text).toContain("'Qto_WallBaseQuantities'");
    expect(out2.report.warnings.filter((x) => x.includes("Material layers") || x.includes("quantit"))).toEqual([]);
  });

  it("a native wall with no exterior side: its layers go out as a set without a usage, with a warning, and read back without them", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = wallAt(f, "W", [0, 0], 3000, 200);
    associate(f, usage(f, layerSet(f, "Cavity", BRICK_WALL), "AXIS2", "POSITIVE", -100), wall);
    const landed = landImport(opts.model, plan(f).records).model;
    const w = Object.values(landed.elements).find((e) => e.kind === "wall");
    if (w?.kind !== "wall") throw new Error("no wall");
    const { "material.exterior_side": _side, ...values } = w.values ?? {};
    const model = { ...landed, elements: { ...landed.elements, [w.id]: { ...w, values } } };
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    expect(out.text).not.toContain("IFCMATERIALLAYERSETUSAGE");
    expect(out.text).toContain("IFCMATERIALLAYERSET(");
    expect(out.report.warnings).toContain("Material layers of 1 wall, slabs or roofs from an IFC file are in this one without saying which face each layer is on (1 wall has no exterior side set), so they read back without their layers.");
    const back = importIfc(out.text, { model: empty(), referenceId: "ref", sourceKey: "rt", ...READ });
    expect(valueOf(back.records.find((r) => r.kind === "wall"), "material.layer_set")).toBeUndefined();
    // The model's own wall (not from an IFC file) writes the same set without a warning: on main it wrote none.
    const { provenance: _from, ...native } = { ...w, values };
    const own = exportIfc({ model: { ...landed, elements: { ...landed.elements, [w.id]: native as BimElement } }, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    expect(own.text).toContain("IFCMATERIALLAYERSET(");
    expect(own.report.warnings.filter((x) => x.includes("Material layers"))).toEqual([]);
  });
});
