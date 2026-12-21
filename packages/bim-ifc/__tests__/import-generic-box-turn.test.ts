/**
 * @jest-environment node
 *
 * A generic model is a box a part stores turned about the vertical. When the file's own placement can't seat it
 * (lying on its side, upside down, or with the box turned inside it), the importer reads the box's turn from the
 * shape itself, and still checks every face against the box it stores. A box tilted out of level stays linked with
 * that reason; anything that isn't exactly a box stays linked as before.
 */
import { landImport, withUpgradePolicy, type BimElement, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, importIfc, readIfcSource, readStep } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "turn", sourceId: "v1", label: "Other tool", disciplines: ["architecture"] };
const project = { id: "p", name: "Turned boxes" };
const timeStamp = "2026-12-16T00:00:00";

const ofKind = <K extends BimElement["kind"]>(els: readonly BimElement[], kind: K) => els.filter((e): e is Extract<BimElement, { kind: K }> => e.kind === kind);
const UNSURE = "the importer could not verify a matching box, upright prism or cylinder";
const TILTED = "it is a box tilted out of level, and a generic model here only turns about the vertical";
const LYING = "it is a beam, column or member lying on its side, and a generic model here keeps those only upright";
const LEANING = "it is a prism or cylinder tilted, neither plumb nor level, and a generic model here only stands upright or lies level";

type V = readonly [number, number, number];

/** A product of `entity` on Level 1 placed at `at` with its own z and x axes, its body `make`. */
function placed(t: IfcText, entity: string, at: V, z: V, x: V, body: number, rest = "$", tag = "T-1"): number {
  const p = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3(at, z, x));
  const id = t.add(entity, `${t.guid()},$,'Mullion',$,$,#${p},#${body},'${tag}',${rest}`);
  const s = t.storeys.get("Level 1");
  if (s) t.contained.set(s, [...(t.contained.get(s) ?? []), id]);
  return id;
}

function start(units: "mm" | "ft" = "mm"): IfcText {
  const t = IfcText.start(units);
  t.storey("Level 1", 0);
  return t;
}

function onlyPart(plan: ReturnType<typeof importIfc>): { part: PartInstance; type: PartTypeElement } {
  const parts = ofKind(plan.records, "part");
  const types = ofKind(plan.records, "part_type");
  expect(parts).toHaveLength(1);
  expect(types).toHaveLength(1);
  return { part: parts[0] as PartInstance, type: types[0] as PartTypeElement };
}

/** A stored length that is a plain number, as an imported part type's always is. */
const mm = (d: unknown): number => {
  if (typeof d !== "number") throw new Error("expected a number");
  return d;
};

/** The world corners of the box a part stores: its type's box, turned and moved as the part is. */
function corners(part: PartInstance, type: PartTypeElement): { min: number[]; max: number[] } {
  const box = type.definition.geometry[0];
  if (box?.kind !== "box") throw new Error("expected a box");
  const a = (part.rotationDeg * Math.PI) / 180;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const [cx, cy, cz] = box.center.map(mm), [dx, dy, dz] = box.size.map(mm);
    const u = cx! + (sx * dx!) / 2, v = cy! + (sy * dy!) / 2, w = cz! + (sz * dz!) / 2;
    const p = [part.position.x + u * Math.cos(a) - v * Math.sin(a), part.position.y + u * Math.sin(a) + v * Math.cos(a), part.offsetMm + w];
    p.forEach((n, i) => { min[i] = Math.min(min[i]!, n); max[i] = Math.max(max[i]!, n); });
  }
  return { min, max };
}

const expectCorners = (got: { min: number[]; max: number[] }, min: V, max: V) => {
  got.min.forEach((n, i) => expect(n).toBeCloseTo(min[i]!, 6));
  got.max.forEach((n, i) => expect(n).toBeCloseTo(max[i]!, 6));
};

const linkedReasons = (plan: ReturnType<typeof importIfc>) => plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked;

describe("importIfc: a generic box placed on its side or upside down comes in at its own turn", () => {
  it("a mullion lying along its length (its placement's z axis level) comes in at its place and size", () => {
    const t = start();
    // As some tools write a transom: the placement's z axis along the length, x axis up.
    placed(t, "IFCMEMBER", [1000, 2000, 3000], [0, -1, 0], [0, 0, 1], t.body([t.extrude(t.rect(50, 150, [-25, 0]), 1400)]), ".MULLION.");
    const plan = importIfc(t.text(), opts);
    const { part, type } = onlyPart(plan);
    expectCorners(corners(part, type), [925, 600, 2950], [1075, 2000, 3000]);
    expect(type.definition.source).toMatchObject({ kind: "ifc", entity: "IfcMember", exportClass: { occurrence: "MULLION", type: "MULLION" } });
    expect(plan.report.stayLinked).toBe(0);
  });

  it("a post placed upside down comes in standing where it was", () => {
    const t = start();
    placed(t, "IFCMEMBER", [500, 500, 2400], [0, 0, -1], [0, -1, 0], t.body([t.extrude(t.rect(50, 150), 2400)]), ".MULLION.");
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectCorners(corners(part, type), [425, 475, 0], [575, 525, 2400]);
  });

  it("a box turned inside its placement keeps that turn", () => {
    const t = start();
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    t.product("Level 1", "IFCPLATE", "Panel", [0, 0, 0], t.body([t.extrude(t.rect(1000, 20, [0, 0], [c, s]), 2000)]), ".SHEET.");
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expect(((part.rotationDeg % 90) + 90) % 90).toBeCloseTo(30, 9);
    const box = type.definition.geometry[0];
    expect(box?.kind === "box" && box.size.map(mm).sort((a, b) => a - b)).toEqual([20, 1000, 2000]);
  });

  it("a box written as faces, with its placement on its side and turned in plan, comes in at its turn", () => {
    const t = start();
    // A 200 x 100 x 3000 block lying along the placement's z, which points 30 degrees round from east.
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const at = [[0, 0, 0], [200, 0, 0], [200, 100, 0], [0, 100, 0], [0, 0, 3000], [200, 0, 3000], [200, 100, 3000], [0, 100, 3000]].map(([x, y, z]) => t.pt(x!, y!, z!));
    const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].map((side) => {
      const loop = t.add("IFCPOLYLOOP", `(${side.map((i) => `#${at[i]}`).join(",")})`);
      return t.add("IFCFACE", `(#${t.add("IFCFACEOUTERBOUND", `#${loop},.T.`)})`);
    });
    const brep = t.add("IFCFACETEDBREP", `#${t.add("IFCCLOSEDSHELL", `(${faces.map((f) => `#${f}`).join(",")})`)}`);
    placed(t, "IFCMEMBER", [0, 0, 500], [c, s, 0], [0, 0, 1], t.body([brep], "Body", "Brep"), ".MULLION.");
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expect(((part.rotationDeg % 90) + 90) % 90).toBeCloseTo(30, 9);
    const box = type.definition.geometry[0];
    expect(box?.kind === "box" && box.size.map((n) => Math.round(mm(n) * 1e6) / 1e6).sort((a, b) => a - b)).toEqual([100, 200, 3000]);
    expect(part.offsetMm).toBeCloseTo(500, 6);
  });

  it("copies placed alike share one part type", () => {
    const t = start();
    const body = t.body([t.extrude(t.rect(50, 150), 1400)]);
    const ids = [0, 1, 2].map((i) => placed(t, "IFCMEMBER", [i * 2000, 0, 3000], [1, 0, 0], [0, 0, 1], body, "$", `M${i}`));
    t.type("IFCMEMBERTYPE", "Transom", ids, "MULLION");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toHaveLength(3);
    expect(ofKind(plan.records, "part_type")).toHaveLength(1);
  });

  it("in feet, and far from the origin", () => {
    const t = start("ft");
    // 10 km east in feet: 32,808.4 ft.
    placed(t, "IFCMEMBER", [32808.4, 100, 10], [0, 1, 0], [0, 0, 1], t.body([t.extrude(t.rect(0.5, 1, [-0.25, 0]), 4)]), ".MULLION.");
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    const ft = 304.8;
    expectCorners(corners(part, type), [32808.4 * ft - 152.4, 100 * ft, 9.5 * ft], [32808.4 * ft + 152.4, 104 * ft, 10 * ft]);
  });

  it("a proxy on its side comes in as a generic model", () => {
    const t = start();
    // Lying along a direction 53 degrees round from east, so the box around it in plan isn't the box itself.
    placed(t, "IFCBUILDINGELEMENTPROXY", [0, 0, 1000], [0.6, 0.8, 0], [0, 0, 1], t.body([t.extrude(t.rect(200, 300, [-100, 0]), 600)]), "$");
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectCorners(corners(part, type), [-120, -90, 800], [480, 570, 1000]);
  });

  it("a mapped copy scaled evenly and placed on its side comes in at the scaled size", () => {
    const t = start();
    const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${t.add("IFCSHAPEREPRESENTATION", `$,'Body','SweptSolid',(#${t.extrude(t.rect(100, 50), 1500)})`)}`);
    const op = t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3D", `$,$,#${t.pt(0, 0, 0)},2.,$`);
    placed(t, "IFCMEMBER", [0, 0, 1000], [1, 0, 0], [0, 0, 1], t.body([t.add("IFCMAPPEDITEM", `#${map},#${op}`)], "Body", "MappedRepresentation"), ".MULLION.");
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectCorners(corners(part, type), [0, -50, 900], [3000, 50, 1100]);
  });

  it("copies drawn exactly 45 degrees round in their placements, far from the origin, come in alike as one type", () => {
    const t = start();
    const body = t.body([t.extrude(t.rect(1000, 50, [0, 0], [Math.SQRT1_2, Math.SQRT1_2]), 600)]);
    const ids = [0, 1, 2, 3, 4, 5].map((i) => t.product("Level 1", "IFCPLATE", "Panel", [123456.789 * (i + 1), 98765.4321 * i, 0], body, "$", { tag: `P${i}` }));
    t.type("IFCPLATETYPE", "Panel", ids, "SHEET");
    const plan = importIfc(t.text(), opts);
    const parts = ofKind(plan.records, "part");
    expect(parts).toHaveLength(6);
    expect(new Set(parts.map((p) => p.rotationDeg.toFixed(6)))).toEqual(new Set(["45.000000"]));
    expect(ofKind(plan.records, "part_type")).toHaveLength(1);
    parts.forEach((p, i) => {
      expect(p.position.x).toBeCloseTo(123456.789 * (i + 1), 6);
      expect(p.position.y).toBeCloseTo(98765.4321 * i, 6);
    });
  });

  it("writes it back as the same class at the same place, and it comes in again", () => {
    const t = start();
    placed(t, "IFCMEMBER", [1000, 2000, 3000], [0, -1, 0], [0, 0, 1], t.body([t.extrude(t.rect(50, 150, [-25, 0]), 1400)]), ".MULLION.");
    const plan = importIfc(t.text(), opts);
    const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const out = exportIfc({ model, project, timeStamp });
    expect(danglingReferences(readStep(out.text))).toEqual([]);
    const back = readIfcSource(out.text, opts).products.find((p) => p.entity === "IfcMember");
    expect(back?.predefinedType).toBe("MULLION");
    const b = back?.geometry.bounds;
    expect(b && [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((n) => Math.round(n * 1000) / 1000)).toEqual([925, 600, 2950, 1075, 2000, 3000]);
    expect(importIfc(out.text, opts).report.converted).toBe(1);
  });
});

describe("importIfc: what isn't exactly a level box still stays linked", () => {
  it.each<[string, V, V]>([
    ["leaning 45 degrees", [1, 0, 1], [0, 1, 0]],
    ["tilted a hundredth of a degree", [0.0002, 0, 1], [0, 1, 0]],
  ])("a box %s stays linked, and says it is tilted", (_what, z, x) => {
    const t = start();
    placed(t, "IFCMEMBER", [0, 0, 0], z, x, t.body([t.extrude(t.rect(100, 100), 3000)]), ".MULLION.");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([{ reason: TILTED, count: 1 }]);
  });

  it("does not call a leaning trapezoid a tilted box just because its first two edges meet at right angles", () => {
    const t = start();
    const body = t.body([t.extrude(t.polygon([[0, 0], [150, 0], [150, 50], [0, 40]]), 2100)]);
    placed(t, "IFCMEMBER", [9000, 1000, 2000], [1, 0, 1], [0, 1, 0], body, ".MULLION.");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    // A prism leaning out of plumb, which is what it is.
    expect(linkedReasons(plan)).toEqual([{ reason: LEANING, count: 1 }]);
  });

  it.each<[string, (t: IfcText) => number, string]>([
    // Exact prisms, but lying down: a beam, column or member is left for steel framing, so it stays linked.
    ["a notched outline", (t) => t.extrude(t.polygon([[0, 0], [200, 0], [200, 90], [190, 90], [190, 100], [0, 100]]), 3000), LYING],
    ["a hollow section", (t) => t.extrude(t.add("IFCRECTANGLEHOLLOWPROFILEDEF", ".AREA.,$,$,100.,100.,5.,$,$"), 3000), UNSURE],
    ["an outline with a hole", (t) => {
      const loop = (d: number) => t.add("IFCPOLYLINE", `(#${t.pt(-d, -d)},#${t.pt(d, -d)},#${t.pt(d, d)},#${t.pt(-d, d)},#${t.pt(-d, -d)})`);
      return t.extrude(t.add("IFCARBITRARYPROFILEDEFWITHVOIDS", `.AREA.,$,#${loop(100)},(#${loop(10)})`), 3000);
    }, UNSURE],
    ["a skewed push", (t) => t.extrude(t.rect(100, 100), 3000, null, [0.01, 0, 1]), LEANING],
    ["a parallelogram outline", (t) => t.extrude(t.polygon([[0, 0], [200, 0], [210, 100], [10, 100]]), 3000), LYING],
  ])("%s on its side stays linked", (_what, make, reason) => {
    const t = start();
    placed(t, "IFCMEMBER", [0, 0, 1000], [1, 0, 0], [0, 0, 1], t.body([make(t)]), ".MULLION.");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([{ reason, count: 1 }]);
  });

  /** A brep block on its side; `fault` breaks it. */
  function brepOnSide(fault: "missing" | "inward" | "notched"): ReturnType<typeof importIfc> {
    const t = start();
    const pts = [[0, 0, 0], [200, 0, 0], [200, 100, 0], [0, 100, 0], [0, 0, 3000], [200, 0, 3000], [200, 100, 3000], [0, 100, fault === "notched" ? 2990 : 3000]];
    const at = pts.map(([x, y, z]) => t.pt(x!, y!, z!));
    const sides = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    const faces = sides.slice(0, fault === "missing" ? 5 : 6).map((side) => {
      const loop = t.add("IFCPOLYLOOP", `(${(fault === "inward" ? [...side].reverse() : side).map((i) => `#${at[i]}`).join(",")})`);
      return t.add("IFCFACE", `(#${t.add("IFCFACEOUTERBOUND", `#${loop},.T.`)})`);
    });
    const brep = t.add("IFCFACETEDBREP", `#${t.add("IFCCLOSEDSHELL", `(${faces.map((f) => `#${f}`).join(",")})`)}`);
    placed(t, "IFCMEMBER", [0, 0, 1000], [1, 0, 0], [0, 0, 1], t.body([brep], "Body", "Brep"), ".MULLION.");
    return importIfc(t.text(), opts);
  }

  it.each(["missing", "inward", "notched"] as const)("a brep block on its side with a %s face stays linked", (fault) => {
    const plan = brepOnSide(fault);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.stayLinked).toBe(1);
  });

  it("a box on its side with an opening cut into it stays linked", () => {
    const t = start();
    const member = placed(t, "IFCMEMBER", [0, 0, 1000], [1, 0, 0], [0, 0, 1], t.body([t.extrude(t.rect(200, 300), 600)]), ".MULLION.");
    const placement = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([0, 0, 1000]));
    const opening = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Void',$,$,#${placement},#${t.body([t.extrude(t.rect(50, 50), 300)])},$,.OPENING.`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${member},#${opening}`);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([{ reason: UNSURE, count: 1 }]);
  });

  it("a mapped copy turned by its operator, which the box check can't follow, stays linked", () => {
    const t = start();
    const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${t.add("IFCSHAPEREPRESENTATION", `$,'Body','SweptSolid',(#${t.extrude(t.rect(100, 50), 1500)})`)}`);
    const op = t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3D", `#${t.dir(0, 0, 1)},$,#${t.pt(0, 0, 0)},1.,#${t.dir(-1, 0, 0)}`);
    placed(t, "IFCMEMBER", [0, 0, 1000], [0, 0, 1], [1, 0, 0], t.body([t.add("IFCMAPPEDITEM", `#${map},#${op}`)], "Body", "MappedRepresentation"), ".MULLION.");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.stayLinked).toBe(1);
  });

  it("two members on their sides sharing a GlobalId both stay linked", () => {
    const t = start();
    const body = t.body([t.extrude(t.rect(50, 150), 1400)]);
    placed(t, "IFCMEMBER", [0, 0, 3000], [1, 0, 0], [0, 0, 1], body, ".MULLION.", "A");
    placed(t, "IFCMEMBER", [0, 2000, 3000], [1, 0, 0], [0, 0, 1], body, ".MULLION.", "B");
    const text = t.text();
    const ids = [...text.matchAll(/IFCMEMBER\('([^']+)'/g)].map((m) => m[1]!);
    const plan = importIfc(text.replace(`IFCMEMBER('${ids[1]}'`, `IFCMEMBER('${ids[0]}'`), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.stayLinked).toBe(2);
  });
});
