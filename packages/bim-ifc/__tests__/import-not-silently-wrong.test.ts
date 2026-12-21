/**
 * @jest-environment node
 *
 * The importer must not be silently wrong: an object either comes in as the file draws it, or it stays on the linked
 * model with a reason. Each case here came in wrong (or stopped the whole import) before.
 */
import type { BimElement } from "@permitzip/bim-kernel";
import { importIfc, readIfcSource } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "sw", sourceId: "v1", label: "Other tool", disciplines: ["architecture", "structural"] };

const ofKind = <K extends BimElement["kind"]>(els: readonly BimElement[], kind: K) => els.filter((e): e is Extract<BimElement, { kind: K }> => e.kind === kind);

/** Every reason a product stayed linked, with its count, over all classes. */
function linked(plan: ReturnType<typeof importIfc>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of plan.report.classes) for (const l of line.linked) out[l.reason] = (out[l.reason] ?? 0) + l.count;
  return out;
}

/** A 300 x 300 mm column, `height` tall, at `at`. */
function column(t: IfcText, at: readonly [number, number, number], height = 3000, name = "C") {
  return t.product("Level 1", "IFCCOLUMN", name, at, t.body([t.extrude(t.rect(300, 300), height)]), ".COLUMN.");
}

describe("two products with the same GlobalId", () => {
  it("import what is safe, and both stay linked with the reason", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    column(t, [0, 0, 0], 3000, "First");
    column(t, [2000, 0, 0], 3000, "Second");
    column(t, [4000, 0, 0], 3000, "Third");
    // The second and third column share the GlobalId the fixture gave the second.
    const text = t.text();
    const ids = [...text.matchAll(/IFCCOLUMN\('([^']+)'/g)].map((m) => m[1] as string);
    const plan = importIfc(text.replace(`IFCCOLUMN('${ids[2]}'`, `IFCCOLUMN('${ids[1]}'`), opts);
    expect(ofKind(plan.records, "column").map((c) => c.provenance?.ifcGlobalId)).toEqual([ids[0]]);
    expect(linked(plan)).toEqual({ [`another object in the file has the same GlobalId (${ids[1]}), so neither can be told apart`]: 2 });
  });

  it("a product whose GlobalId is a storey's stays linked, and the storey still becomes a level", () => {
    const t = IfcText.start();
    t.storey("Level 2", 3000);
    t.storey("Level 1", 0);
    column(t, [0, 0, 0]);
    const text = t.text();
    const storey = /IFCBUILDINGSTOREY\('([^']+)'/.exec(text)?.[1] as string;
    const col = /IFCCOLUMN\('([^']+)'/.exec(text)?.[1] as string;
    const plan = importIfc(text.replace(`IFCCOLUMN('${col}'`, `IFCCOLUMN('${storey}'`), opts);
    expect(ofKind(plan.records, "column")).toHaveLength(0);
    expect(ofKind(plan.records, "level").map((l) => l.name)).toEqual(["Level 2"]);
    expect(Object.keys(linked(plan))).toEqual([`another object in the file has the same GlobalId (${storey}), so neither can be told apart`]);
  });
});

describe("every IFC SI prefix on the length unit", () => {
  it.each([
    ["DECA", 0.03, 0.3],
    ["HECTO", 0.003, 0.03],
    ["MICRO", 300000, 3000000],
    ["NANO", 3e8, 3e9],
  ])("%s metres", (prefix, side, height) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    t.product("Level 1", "IFCCOLUMN", "C", [0, 0, 0], t.body([t.extrude(t.rect(side, side), height)]), ".COLUMN.");
    const plan = importIfc(t.text().replace("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)", `IFCSIUNIT(*,.LENGTHUNIT.,.${prefix}.,.METRE.)`), opts);
    const [c] = ofKind(plan.records, "column");
    expect(c?.size.x).toBeCloseTo(300, 6);
    expect(c?.height).toBeCloseTo(3000, 6);
  });
});

describe("a mapped item with a different scale on each axis", () => {
  /** A column drawn as a 300 x 300 x 1500 mm map item, put in by an operator with `scales` (Scale, Scale2, Scale3). */
  function mapped(scales: string, nonuniform?: boolean, profile?: (t: IfcText) => number): ReturnType<typeof importIfc>;
  function mapped(scales: string, nonuniform: boolean, profile: ((t: IfcText) => number) | undefined, read: true): ReturnType<typeof readIfcSource>;
  function mapped(scales: string, nonuniform = true, profile?: (t: IfcText) => number, read = false) {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const solid = t.extrude(profile ? profile(t) : t.rect(300, 300), 1500);
    const rep = t.add("IFCSHAPEREPRESENTATION", `#${t.context},'Body','SweptSolid',(#${solid})`);
    const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${rep}`);
    const op = t.add(nonuniform ? "IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM" : "IFCCARTESIANTRANSFORMATIONOPERATOR3D", `$,$,#${t.pt(0, 0, 0)},${scales}`);
    const item = t.add("IFCMAPPEDITEM", `#${map},#${op}`);
    t.product("Level 1", "IFCCOLUMN", "C", [1000, 1000, 0], t.body([item], "Body", "MappedRepresentation"), ".COLUMN.");
    return read ? readIfcSource(t.text(), opts) : importIfc(t.text(), opts);
  }

  it("reads each axis's own scale", () => {
    const [c] = ofKind(mapped("1.,$,1.,2.").records, "column");
    expect(c).toMatchObject({ size: { x: 300, y: 300 }, height: 3000 });
  });

  it("reads Scale2 and Scale3 left unset as the common scale", () => {
    const [c] = ofKind(mapped("2.,$,$,$").records, "column");
    expect(c).toMatchObject({ size: { x: 600, y: 600 }, height: 3000 });
  });

  it("scales a circle evenly scaled, and reads one scaled unevenly (an ellipse) as unread", () => {
    const round = (t: IfcText) => t.circle(150);
    const [even] = mapped("2.,$,2.,1.", true, round, true).products;
    expect(even?.geometry.unread).toBeNull();
    expect(even?.geometry.extrusions[0]?.circle?.radius).toBeCloseTo(300, 6);
    expect(even?.geometry.bounds?.max.z).toBeCloseTo(1500, 6);
    const [uneven] = mapped("1.,$,2.,1.", true, round, true).products;
    expect(uneven?.geometry.unread).toBe("a circle scaled unevenly (an ellipse)");
    expect(uneven?.geometry.extrusions[0]?.circle).toBeUndefined();
  });
  it("a square section turned in its own plane, under an uneven map, is a rhombus: it isn't read as a rectangle", () => {
    const turned = (t: IfcText) => t.rect(300, 300, [0, 0], [Math.SQRT1_2, Math.SQRT1_2]);
    const [rhombus] = mapped("1.,$,2.,1.", true, turned, true).products;
    expect(rhombus?.geometry.extrusions[0]?.rectangle).toBeUndefined();
    // Read as what it is: a rhombus, the column's own section outline (#923), never a rectangle.
    const rhombi = ofKind(mapped("1.,$,2.,1.", true, turned).records, "column");
    expect(rhombi).toHaveLength(1);
    expect(rhombi[0]).toMatchObject({ sectionOutline: expect.any(Array) });
    expect(rhombi[0]?.kind === "column" ? rhombi[0].sectionOutline : []).toHaveLength(4);
    // Unturned, the same map still gives a 300 x 600 rectangle, read from its corners.
    const [c] = ofKind(mapped("1.,$,2.,1.").records, "column");
    expect(c).toMatchObject({ size: { x: 300, y: 600 }, height: 1500 });
  });
});

describe("wall features after a top cut", () => {
  function cut(t: IfcText, length: number, height: number, slope: number): number {
    const body = t.extrude(t.rect(length, 200, [length / 2, 0]), 3000);
    const plane = t.add("IFCPLANE", `#${t.axis3([0, 0, height], [slope, 0, 1], [0, 1, 0])}`);
    const above = t.add("IFCHALFSPACESOLID", `#${plane},.F.`);
    return t.add("IFCBOOLEANCLIPPINGRESULT", `.DIFFERENCE.,#${body},#${above}`);
  }

  it.each([1, 2])("preserves the end heights when mapping the wall along X by %i", (scale) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const rep = t.add("IFCSHAPEREPRESENTATION", `#${t.context},'Body','Clipping',(#${cut(t, 2000, 3000, 0.2)})`);
    const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${rep}`);
    const op = t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM", `$,$,#${t.pt(0, 0, 0)},${scale}.,$,1.,1.`);
    const item = t.add("IFCMAPPEDITEM", `#${map},#${op}`);
    t.product("Level 1", "IFCWALL", "W", [0, 0, 0], t.body([item], "Body", "MappedRepresentation"), ".STANDARD.");
    const [wall] = ofKind(importIfc(t.text(), opts).records, "wall");
    expect(wall?.bodyProfile?.map((s) => s.topMm).sort()).toEqual([2600, 3000]);
  });

  it.each([2000, 3000])("uses both cut edges for the opening allowance under a %i mm top", (height) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    // Foot rises from 500 to 1500 mm. A 0.09 m² void takes 2.25% of the shorter wall, 1.125% of the taller.
    const plane = t.add("IFCPLANE", `#${t.axis3([0, 0, 500], [0.25, 0, -1], [0, 1, 0])}`);
    const below = t.add("IFCHALFSPACESOLID", `#${plane},.F.`);
    const body = t.add("IFCBOOLEANCLIPPINGRESULT", `.DIFFERENCE.,#${cut(t, 4000, height, 0)},#${below}`);
    const wall = t.product("Level 1", "IFCWALL", "W", [0, 0, 0], t.body([body], "Body", "Clipping"), ".STANDARD.");
    const p = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([2000, 0, 1300]));
    const hole = t.body([t.extrude(t.rect(300, 400), 300)]);
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Void',$,$,#${p},#${hole},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
    const plan = importIfc(t.text(), opts);
    const walls = ofKind(plan.records, "wall");
    expect(walls).toHaveLength(height === 2000 ? 0 : 1);
    if (height === 2000) expect(Object.keys(linked(plan)).join()).toMatch(/1 opening with nothing in it/);
    else expect(walls[0]?.bodyProfile?.map((s) => s.baseMm).sort((a, b) => a - b)).toEqual([500, 1500]);
  });

  it.each([750, 3000])("uses the resolved %i mm height for the wall allowance", (height) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.product("Level 1", "IFCWALL", "W", [0, 0, 0], t.body([cut(t, 4000, height, 0)], "Body", "Clipping"), ".STANDARD.");
    const p = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([2000, 0, 100]));
    // A niche 190 deep into the 200 wall: one it can't hold as an opening, 2.85% of the shorter wall, 0.71% of the taller.
    const hole = t.body([t.extrude(t.rect(300, 190, [0, -5]), 300)]);
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Void',$,$,#${p},#${hole},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "wall")).toHaveLength(height === 750 ? 0 : 1);
    if (height === 750) expect(Object.keys(linked(plan)).join()).toMatch(/1 opening with nothing in it/);
  });
});

describe("a local placement under a grid placement", () => {
  it.each([
    ["IFCFURNISHINGELEMENT", ""],
    ["IFCFOOTING", ",.PAD_FOOTING."],
  ])("does not place a %s from its bounds when the grid origin is unknown", (entity, suffix) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const grid = t.add("IFCGRIDPLACEMENT", "$,$");
    const p = t.place(grid, t.axis3([5000, 0, 0]));
    const body = t.body([t.extrude(t.rect(1200, 800), 500)]);
    const id = t.add(entity, `${t.guid()},$,'Unknown',$,$,#${p},#${body},$${suffix}`);
    t.contained.set(t.storeys.get("Level 1") as number, [id]);
    t.product("Level 1", "IFCFURNISHINGELEMENT", "Control", [1000, 2000, 0], body, "");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "component").map((c) => c.position)).toEqual([{ x: 1000, y: 2000 }]);
    expect(Object.keys(linked(plan)).join()).toMatch(/placed relative to a grid or alignment/);
  });

  it("stays linked with the reason, rather than coming in at the origin", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const grid = t.add("IFCGRIDPLACEMENT", "$,$");
    const p = t.place(grid, t.axis3([5000, 0, 0]));
    const head = `${t.guid()},$,'C',$,$,#${p},#${t.body([t.extrude(t.rect(300, 300), 3000)])},$,.COLUMN.`;
    const id = t.add("IFCCOLUMN", head);
    t.contained.set(t.storeys.get("Level 1") as number, [id]);
    column(t, [0, 0, 0], 3000, "Control");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "column").map((c) => c.position)).toEqual([{ x: 0, y: 0 }]);
    expect(Object.keys(linked(plan)).join()).toMatch(/placed relative to a grid or alignment/);
  });
});

describe("a wall with an opening nothing fills, a recess or a projection", () => {
  function wallWith(feature: (t: IfcText, wall: number) => void) {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.wall("Level 1", "W", [0, 0], 5000, 200, 3000);
    t.wall("Level 1", "Control", [0, 3000], 5000, 200, 3000);
    feature(t, wall);
    return importIfc(t.text(), opts);
  }
  const opening = (t: IfcText, wall: number, kind: string, depth = 400, across = 0) => {
    const shape = t.body([t.extrude(t.rect(900, depth, [0, across]), 2100)]);
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Opening',$,$,#${t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([2000, 0, 0]))},#${shape},$,${kind}`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
    return o;
  };

  it.each([
    // Right through the wall, an empty box opening comes in as the wall's own (import-empty-openings.test.ts); one
    // that stops part way can't, and at 6% of the wall it can't be left out either.
    ["an empty opening part way through", (t: IfcText, w: number) => void opening(t, w, ".OPENING.", 100, 50), /1 opening with nothing in it \(it stops part way through the wall\)/],
    ["a recess", (t: IfcText, w: number) => void opening(t, w, ".RECESS."), /1 recess/],
    ["a projection", (t: IfcText, w: number) => {
      // A 600 x 300 mm pilaster the wall's full height: 9% of the wall's volume.
      const shape = t.body([t.extrude(t.rect(600, 300), 3000)]);
      const p = t.add("IFCPROJECTIONELEMENT", `${t.guid()},$,'Pilaster',$,$,#${t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([1000, 150, 0]))},#${shape},$,$`);
      t.add("IFCRELPROJECTSELEMENT", `${t.guid()},$,$,$,#${w},#${p}`);
    }, /1 projection/],
  ])("%s keeps the wall linked", (_what, feature, reason) => {
    const plan = wallWith(feature);
    // Only the control wall, 3 m away, comes in.
    expect(ofKind(plan.records, "wall").map((w) => w.start.y)).toEqual([3000]);
    expect(Object.keys(linked(plan)).join()).toMatch(reason);
  });

  it("a small pocket (under 2% of the wall) leaves the wall to come in, and the report says so", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.wall("Level 1", "W", [0, 0], 5000, 200, 3000);
    // 150 x 150 mm, 150 into the 200 mm wall: about 0.11% of its volume, and not right through, so not an opening of its own.
    const shape = t.body([t.extrude(t.rect(150, 150, [0, 25]), 150)]);
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Duct hole',$,$,#${t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([2000, 0, 2400]))},#${shape},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "wall")).toHaveLength(1);
    expect(plan.report.notes).toContain("W: came in without the file's 1 opening with nothing in it (under 2% of its volume, none larger than 0.1 m²)");
  });

  it("an opening whose body can't be measured keeps the wall linked, however small", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.wall("Level 1", "W", [0, 0], 5000, 200, 3000);
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Hole',$,$,#${t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([2000, 0, 0]))},$,$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
    expect(ofKind(importIfc(t.text(), opts).records, "wall")).toHaveLength(0);
  });

  it("an opening a door fills still cuts the wall that comes in", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.wall("Level 1", "W", [0, 0], 5000, 200, 3000);
    t.door("Level 1", wall, [0, 0], 2000, 900, 2100, "D1");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "wall")).toHaveLength(1);
    expect(ofKind(plan.records, "opening")).toHaveLength(1);
  });
});

describe("a building element proxy that isn't a box", () => {
  const proxy = (shape: (t: IfcText) => number, axis?: readonly [number, number, number]) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    t.product("Level 1", "IFCBUILDINGELEMENTPROXY", "Thing", [1000, 1000, 0], shape(t), "$", axis ? { axis } : {});
    return importIfc(t.text(), opts);
  };

  it("a round post comes in as an upright cylinder, not as the square around it", () => {
    const plan = proxy((t) => t.body([t.extrude(t.circle(150), 1000)]));
    expect(ofKind(plan.records, "part").map((p) => [p.position.x, p.position.y, p.offsetMm])).toEqual([[1000, 1000, 0]]);
    expect(ofKind(plan.records, "part_type")[0]?.definition.geometry).toEqual([{ kind: "cylinder", center: [0, 0, 500], radius: 150, height: 1000, axis: "z" }]);
  });

  it("a thin bar drawn on the diagonal of its placement comes in as itself, turned, not as the box around it", () => {
    // A 4 m x 50 mm bar at 45° in its own placement: its envelope is (4.05 ÷ √2) m square, about 41 times the bar’s volume.
    const plan = proxy((t) => t.body([t.extrude(t.rect(4000, 50, [0, 0], [Math.SQRT1_2, Math.SQRT1_2]), 100)]));
    const [part] = ofKind(plan.records, "part");
    expect(part?.rotationDeg).toBeCloseTo(45, 9);
    expect(part?.position.x).toBeCloseTo(1000, 6);
    expect(part?.position.y).toBeCloseTo(1000, 6);
    expect(part?.offsetMm).toBeCloseTo(0, 6);
    const [box] = ofKind(plan.records, "part_type")[0]?.definition.geometry ?? [];
    expect(box).toEqual({ kind: "box", center: [0, 0, 50], size: [4000, 50, 100] });
  });

  it("an L-shaped piece comes in as its own outline, not as the square around it", () => {
    const plan = proxy((t) => t.body([t.extrude(t.polygon([[0, 0], [1000, 0], [1000, 200], [200, 200], [200, 1000], [0, 1000]]), 500)]));
    // Its point the middle of its plan box: the L from there.
    expect(ofKind(plan.records, "part").map((p) => [p.position.x, p.position.y])).toEqual([[1500, 1500]]);
    expect(ofKind(plan.records, "part_type")[0]?.definition.geometry).toEqual([{ kind: "extrusion", z: 0, height: 500, profile: [[-500, -500], [500, -500], [500, -300], [-300, -300], [-300, 500], [-500, 500]] }]);
  });

  /** A 600 x 400 x 900 mm box as a face set whose bottom is split into four triangles. */
  const meshBox = (closed: string, change: (s: string) => string = (s) => s) => (t: IfcText) => {
    const coords = t.add("IFCCARTESIANPOINTLIST3D", "((0.,0.,0.),(600.,0.,0.),(600.,400.,0.),(0.,400.,0.),(0.,0.,900.),(600.,0.,900.),(600.,400.,900.),(0.,400.,900.),(300.,200.,0.))");
    const sides = "(1,9,2),(2,9,3),(3,9,4),(4,9,1),(5,6,7),(5,7,8),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,4,8),(3,8,7),(4,1,5),(4,5,8)";
    return t.body([t.add("IFCTRIANGULATEDFACESET", `#${coords},$,${closed},(${change(sides)}),$`)], "Body", "Tessellation");
  };

  it("a box drawn as a closed mesh still comes in", () => {
    const plan = proxy(meshBox(".T."));
    // Drawn from its insertion point at one corner, so the box hangs off that point.
    expect(ofKind(plan.records, "part_type")[0]?.definition.geometry).toEqual([{ kind: "box", center: [300, 200, 450], size: [600, 400, 900] }]);
  });

  it.each<[string, (s: string) => string]>([
    ["an omitted bottom triangle", (s) => s.replace("(1,9,2),", "")],
    ["a duplicate covering a missing triangle", (s) => s.replace("(2,9,3)", "(1,9,2)")],
    ["an inward triangle", (s) => s.replace("(2,9,3)", "(3,9,2)")],
  ])("keeps a nominally closed mesh with %s linked even at the full box volume", (_, change) => {
    expect(ofKind(proxy(meshBox(".T.", change)).records, "part")).toHaveLength(0);
  });

  it("keeps a 500 mm deep notch even when the solid fills 99% of its box: it comes in as the notched outline", () => {
    const notched: [number, number][] = [[0, 0], [1000, 0], [1000, 1000], [510, 1000], [510, 500], [490, 500], [490, 1000], [0, 1000]];
    const plan = proxy((t) => t.body([t.extrude(t.polygon(notched), 1000)]));
    expect(ofKind(plan.records, "part_type")[0]?.definition.geometry).toEqual([{ kind: "extrusion", z: 0, height: 1000, profile: notched.map(([x, y]) => [x - 500, y - 500]) }]);
  });

  it("does not prove a proxy by its extrusion before a separate through cut", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const body = t.body([t.extrude(t.rect(1000, 1000), 1000)]);
    const id = t.product("Level 1", "IFCBUILDINGELEMENTPROXY", "Cut", [0, 0, 0], body, "$");
    const p = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([0, 0, 0]));
    const hole = t.body([t.extrude(t.rect(500, 500), 1000)]);
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Void',$,$,#${p},#${hole},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${id},#${o}`);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toHaveLength(0);
    expect(Object.keys(linked(plan)).join()).toMatch(/openings or projections/);
  });

  it("the same mesh the file doesn't say is closed stays linked", () => {
    const plan = proxy(meshBox(".F."));
    expect(ofKind(plan.records, "part")).toHaveLength(0);
    expect(Object.keys(linked(plan))).toEqual(["its shape is a mesh, and a generic model here can only be a box, upright prism or cylinder"]);
  });

  it("keeps all three scales on a mapped box, but refuses an invalid axis", () => {
    const mapped = (z: number) => proxy((t) => {
      const solid = t.extrude(t.rect(300, 200), 1500);
      const rep = t.add("IFCSHAPEREPRESENTATION", `#${t.context},'Body','SweptSolid',(#${solid})`);
      const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${rep}`);
      const op = t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM", `$,$,#${t.pt(0, 0, 0)},2.,$,3.,${z}.`);
      return t.body([t.add("IFCMAPPEDITEM", `#${map},#${op}`)], "Body", "MappedRepresentation");
    });
    expect(ofKind(mapped(4).records, "part_type")[0]?.definition.geometry).toEqual([{ kind: "box", center: [0, 0, 3000], size: [600, 600, 6000] }]);
    expect(ofKind(mapped(-4).records, "part")).toHaveLength(0);
  });

  it("a box still comes in, turned as the file turns it", () => {
    const plan = proxy((t) => t.body([t.extrude(t.rect(600, 400), 900)]), [0, 1, 0]);
    const [part] = ofKind(plan.records, "part");
    expect(part).toMatchObject({ rotationDeg: 90 });
    expect(ofKind(plan.records, "part_type")[0]?.definition.geometry).toEqual([{ kind: "box", center: [0, 0, 450], size: [600, 400, 900] }]);
  });
});

describe("trying to break it", () => {
  it.each([false, true])("a door in a wall whose GlobalId is shared stays linked, and says why (column first: %s)", (columnFirst) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    if (columnFirst) column(t, [8000, 0, 0]);
    const wall = t.wall("Level 1", "W", [0, 0], 5000, 200, 3000);
    t.door("Level 1", wall, [0, 0], 2000, 900, 2100, "D1");
    if (!columnFirst) column(t, [8000, 0, 0]);
    const text = t.text();
    const wallId = /IFCWALL\('([^']+)'/.exec(text)?.[1] as string;
    const colId = /IFCCOLUMN\('([^']+)'/.exec(text)?.[1] as string;
    const plan = importIfc(text.replace(`IFCCOLUMN('${colId}'`, `IFCCOLUMN('${wallId}'`), opts);
    expect(plan.records.filter((r) => r.kind === "wall" || r.kind === "opening" || r.kind === "column")).toEqual([]);
    expect(linked(plan)).toMatchObject({ [`another object in the file has the same GlobalId (${wallId}), so neither can be told apart`]: 2, "the wall it is in stays on the linked model": 1 });
  });

  it("a foot defined from decametres", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    t.product("Level 1", "IFCCOLUMN", "C", [0, 0, 0], t.body([t.extrude(t.rect(1, 1), 10)]), ".COLUMN.");
    const foot = "IFCCONVERSIONBASEDUNIT(#900,.LENGTHUNIT.,'FOOT',#901);\n#900=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);\n#901=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.03048),#902);\n#902=IFCSIUNIT(*,.LENGTHUNIT.,.DECA.,.METRE.)";
    const plan = importIfc(t.text().replace("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)", foot), opts);
    const [c] = ofKind(plan.records, "column");
    expect(c?.size.x).toBeCloseTo(304.8, 6);
    expect(c?.height).toBeCloseTo(3048, 6);
  });

  it("a box drawn as a mesh turned inside an unturned placement comes in at its own turn, not as the bigger box around it", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const c = Math.cos(Math.PI / 6), sn = Math.sin(Math.PI / 6);
    const at = (x: number, y: number, z: number) => `(${(x * c - y * sn).toFixed(6)},${(x * sn + y * c).toFixed(6)},${z}.)`;
    const corners = [[0, 0, 0], [600, 0, 0], [600, 400, 0], [0, 400, 0], [0, 0, 900], [600, 0, 900], [600, 400, 900], [0, 400, 900], [300, 200, 0]] as const;
    const coords = t.add("IFCCARTESIANPOINTLIST3D", `(${corners.map(([x, y, z]) => at(x, y, z)).join(",")})`);
    const sides = "(1,9,2),(2,9,3),(3,9,4),(4,9,1),(5,6,7),(5,7,8),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,4,8),(3,8,7),(4,1,5),(4,5,8)";
    t.product("Level 1", "IFCBUILDINGELEMENTPROXY", "Turned", [0, 0, 0], t.body([t.add("IFCTRIANGULATEDFACESET", `#${coords},$,.T.,(${sides}),$`)], "Body", "Tessellation"), "$");
    const plan = importIfc(t.text(), opts);
    const [part] = ofKind(plan.records, "part");
    // Its middle: (300, 200) in the file's own frame, turned 30 degrees.
    expect(part?.rotationDeg).toBeCloseTo(30, 6);
    expect(part?.position.x).toBeCloseTo(300 * c - 200 * sn, 5);
    expect(part?.position.y).toBeCloseTo(300 * sn + 200 * c, 5);
    expect(part?.offsetMm).toBeCloseTo(0, 6);
    const [box] = ofKind(plan.records, "part_type")[0]?.definition.geometry ?? [];
    expect(box?.kind === "box" && box.size.map((n) => Math.round(Number(n) * 1000) / 1000)).toEqual([600, 400, 900]);
  });

  it("a thin opening running 10 m on through the wall counts only what it cuts from the wall", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.wall("Level 1", "W", [0, 0], 5000, 200, 3000);
    // A 150 x 150 mm shaft, 10 m long across the wall: its body is 2.25e8 mm³ (7.5% of the wall), but it cuts 0.15%.
    const shape = t.body([t.extrude(t.rect(150, 10000), 150)]);
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Shaft',$,$,#${t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([2000, 0, 2400]))},#${shape},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
    expect(ofKind(importIfc(t.text(), opts).records, "wall")).toHaveLength(1);
  });

  it("a local placement two levels under a linear placement stays linked", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const linear = t.add("IFCLINEARPLACEMENT", "$,$,$");
    const mid = t.place(linear, t.axis3([0, 0, 0]));
    const p = t.place(mid, t.axis3([5000, 0, 0]));
    const id = t.add("IFCCOLUMN", `${t.guid()},$,'C',$,$,#${p},#${t.body([t.extrude(t.rect(300, 300), 3000)])},$,.COLUMN.`);
    t.contained.set(t.storeys.get("Level 1") as number, [id]);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "column")).toHaveLength(0);
    expect(Object.keys(linked(plan)).join()).toMatch(/placed relative to a grid or alignment/);
  });

  it("a wall that stays linked for another reason gets no note about leaving out a small opening", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.product("Level 1", "IFCWALL", "L", [0, 0, 0], t.body([t.extrude(t.polygon([[0, 0], [5000, 0], [5000, 200], [200, 200], [200, 3000], [0, 3000]]), 3000)]), ".STANDARD.");
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Duct hole',$,$,#${t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([2000, 0, 2400]))},#${t.body([t.extrude(t.rect(150, 200), 150)])},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "wall")).toHaveLength(0);
    expect(plan.report.notes.filter((n) => n.includes("came in without"))).toEqual([]);
  });

  it("an empty opening placed under a grid keeps its wall linked: where it cuts can't be told", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.wall("Level 1", "W", [0, 0], 5000, 200, 3000);
    // Read as if the grid were at the origin, its body would land 3 m off the wall and seem to cut nothing.
    const grid = t.add("IFCGRIDPLACEMENT", "$,$");
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Opening',$,$,#${t.place(grid, t.axis3([-3000, 0, 0]))},#${t.body([t.extrude(t.rect(1500, 400), 2400)])},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
    expect(ofKind(importIfc(t.text(), opts).records, "wall")).toHaveLength(0);
  });

  it.each([0, 1])("measures the face in wall axes for a profile turned by %i eighth turns", (turn) => {
    const planFor = (height: number) => {
      const t = IfcText.start();
      t.storey("Level 1", 0);
      // Rotate the profiles inside unchanged placements. The opening is at the wall midpoint.
      const shape = (width: number, depth: number, up: number) =>
        t.body([t.extrude(t.rect(width, depth, [0, 0], [1, turn]), up)]);
      const wall = t.product("Level 1", "IFCWALL", "W", [0, 0, 0], shape(20000, 200, 3000), ".STANDARD.");
      const p = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([0, 0, 500]));
      // 150 deep, inside the 200 wall: not right through it, so not an opening the wall can hold.
      const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Slot',$,$,#${p},#${shape(150, 150, height)},$,.OPENING.`);
      t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
      return importIfc(t.text(), opts);
    };
    // Both are under 2% by volume. Only the 0.30 m² slot exceeds the face limit.
    const large = planFor(2000);
    expect(ofKind(large.records, "wall")).toHaveLength(0);
    expect(Object.keys(linked(large)).join()).toMatch(/1 opening with nothing in it/);
    expect(large.report.notes.some((n) => n.includes("came in without"))).toBe(false);
    const small = planFor(150);
    expect(ofKind(small.records, "wall")).toHaveLength(1);
    expect(small.report.notes.some((n) => n.includes("came in without"))).toBe(true);
  });

  it("a 1 m x 1 m niche in a 20 m wall keeps it linked, though it is under 2% of the wall's volume", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const wall = t.wall("Level 1", "W", [0, 0], 20000, 300, 4000);
    // 200 into the 300 wall from one face: not right through, so not an opening of its own.
    const o = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Hatch',$,$,#${t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([10000, 0, 1500]))},#${t.body([t.extrude(t.rect(1000, 200, [0, 50]), 1000)])},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${o}`);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "wall")).toHaveLength(0);
    expect(Object.keys(linked(plan)).join()).toMatch(/1 opening with nothing in it/);
  });
});
