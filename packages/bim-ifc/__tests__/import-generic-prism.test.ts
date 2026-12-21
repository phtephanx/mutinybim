/**
 * @jest-environment node
 *
 * A generic model that isn't a box but is exactly an upright prism (an outline of straight edges pushed straight up)
 * or an upright cylinder comes in as that solid, every face checked, and is written back as that solid. Anything
 * not exactly one stays linked: arcs, holes, a crossing or repeated outline, a tilted push, a face missing or turned in.
 */
import { landImport, withUpgradePolicy, type BimElement, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, importIfc, readIfcSource, readStep } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "prism", sourceId: "v1", label: "Other tool", disciplines: ["architecture"] };
const project = { id: "p", name: "Prisms" };
const timeStamp = "2026-12-17T00:00:00";

const ofKind = <K extends BimElement["kind"]>(els: readonly BimElement[], kind: K) => els.filter((e): e is Extract<BimElement, { kind: K }> => e.kind === kind);
const NOT_EXACT = "its shape isn't a box, upright prism or cylinder the importer can verify, so it could come in too big";
const only = (what: string) => `its shape is ${what}, and a generic model here can only be a box, upright prism or cylinder`;
const TILTED = "it is a prism or cylinder tilted, neither plumb nor level, and a generic model here only stands upright or lies level";
const TOO_MANY = "its outline has more than 64 corners, more than a generic model keeps";

type V = readonly [number, number, number];
type P = readonly [number, number];

const L_SHAPE: readonly P[] = [[0, 0], [600, 0], [600, 200], [200, 200], [200, 500], [0, 500]];

function start(units: "mm" | "ft" = "mm"): IfcText {
  const t = IfcText.start(units);
  t.storey("Level 1", 0);
  return t;
}

/** A product of `entity` on Level 1 placed at `at` with its own z and x axes. */
function placed(t: IfcText, entity: string, at: V, z: V | undefined, x: V | undefined, body: number, rest = "$", tag = "T-1"): number {
  const p = t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3(at, z, x));
  const id = t.add(entity, `${t.guid()},$,'Thing',$,$,#${p},#${body},'${tag}',${rest}`);
  const s = t.storeys.get("Level 1");
  if (s) t.contained.set(s, [...(t.contained.get(s) ?? []), id]);
  return id;
}

const proxy = (t: IfcText, at: V, body: number, z?: V, x?: V) => placed(t, "IFCBUILDINGELEMENTPROXY", at, z, x, body);

function onlyPart(plan: ReturnType<typeof importIfc>): { part: PartInstance; type: PartTypeElement } {
  const parts = ofKind(plan.records, "part");
  const types = ofKind(plan.records, "part_type");
  expect(parts).toHaveLength(1);
  expect(types).toHaveLength(1);
  return { part: parts[0] as PartInstance, type: types[0] as PartTypeElement };
}

const mm = (d: unknown): number => {
  if (typeof d !== "number") throw new Error("expected a number");
  return d;
};

/** The world outline, bottom and top a part's extrusion stands at. */
function worldPrism(part: PartInstance, type: PartTypeElement): { outline: number[][]; bottom: number; top: number } {
  const [solid, ...more] = type.definition.geometry;
  expect(more).toEqual([]);
  if (solid?.kind !== "extrusion") throw new Error(`expected an extrusion, got ${solid?.kind}`);
  const a = (part.rotationDeg * Math.PI) / 180;
  const outline = solid.profile.map(([u, v]) => [part.position.x + mm(u) * Math.cos(a) - mm(v) * Math.sin(a), part.position.y + mm(u) * Math.sin(a) + mm(v) * Math.cos(a)]);
  return { outline, bottom: part.offsetMm + mm(solid.z), top: part.offsetMm + mm(solid.z) + mm(solid.height) };
}

/** That the outline is `want`'s corners, the same way round (counter-clockwise), from any starting corner. */
function expectOutline(got: number[][], want: readonly P[], digits = 6): void {
  expect(got).toHaveLength(want.length);
  const ccw = (pts: readonly (readonly number[])[]) => pts.reduce((s, p, i) => s + p[0]! * pts[(i + 1) % pts.length]![1]! - pts[(i + 1) % pts.length]![0]! * p[1]!, 0) > 0;
  const ordered = ccw(want) ? want : [...want].reverse();
  const start = got.findIndex((p) => Math.abs(p[0]! - ordered[0]![0]) < 1e-3 && Math.abs(p[1]! - ordered[0]![1]) < 1e-3);
  expect(start).toBeGreaterThanOrEqual(0);
  ordered.forEach((p, i) => {
    const q = got[(start + i) % got.length]!;
    expect(q[0]).toBeCloseTo(p[0], digits);
    expect(q[1]).toBeCloseTo(p[1], digits);
  });
}

const linkedReasons = (plan: ReturnType<typeof importIfc>) => plan.report.classes.find((c) => c.classId === "gen.generic_model")?.linked;

/** A closed faceted brep of the faces given as corner lists (each run outward). */
function brep(t: IfcText, faces: readonly (readonly V[])[]): number {
  const ids = faces.map((corners) => {
    const loop = t.add("IFCPOLYLOOP", `(${corners.map((c) => `#${t.pt(...c)}`).join(",")})`);
    return t.add("IFCFACE", `(#${t.add("IFCFACEOUTERBOUND", `#${loop},.T.`)})`);
  });
  const solid = t.add("IFCFACETEDBREP", `#${t.add("IFCCLOSEDSHELL", `(${ids.map((i) => `#${i}`).join(",")})`)}`);
  return t.body([solid], "Body", "Brep");
}

/** The faces of the upright prism of `outline` (counter-clockwise) from `z0` to `z1`, each run outward. */
function prismFaces(outline: readonly P[], z0: number, z1: number): V[][] {
  const bottom = [...outline].reverse().map(([x, y]): V => [x, y, z0]);
  const top = outline.map(([x, y]): V => [x, y, z1]);
  const sides = outline.map(([x, y], i): V[] => {
    const [u, v] = outline[(i + 1) % outline.length]!;
    return [[x, y, z0], [u, v, z0], [u, v, z1], [x, y, z1]];
  });
  return [bottom, top, ...sides];
}

/** An indexed triangulated face set of the same prism: top and bottom fanned from the first corner, sides split in two. */
function triangulatedPrism(t: IfcText, outline: readonly P[], z0: number, z1: number): number {
  const n = outline.length;
  const coords = [...outline.map(([x, y]) => `(${x}.,${y}.,${z0}.)`), ...outline.map(([x, y]) => `(${x}.,${y}.,${z1}.)`)];
  const tris: number[][] = [];
  for (let i = 1; i + 1 < n; i++) tris.push([1, i + 2, i + 1], [n + 1, n + i + 1, n + i + 2]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push([i + 1, j + 1, n + j + 1], [i + 1, n + j + 1, n + i + 1]);
  }
  const list = t.add("IFCCARTESIANPOINTLIST3D", `(${coords.join(",")}),$`);
  const set = t.add("IFCTRIANGULATEDFACESET", `#${list},$,.T.,(${tris.map((tri) => `(${tri.join(",")})`).join(",")}),$`);
  return t.body([set], "Body", "Tessellation");
}

describe("importIfc: an upright prism or cylinder that isn't a box comes in as that solid", () => {
  it("an L-shaped extrusion comes in with its outline, bottom and top", () => {
    const t = start();
    proxy(t, [1000, 2000, 300], t.body([t.extrude(t.polygon(L_SHAPE), 2700)]));
    const plan = importIfc(t.text(), opts);
    const { part, type } = onlyPart(plan);
    const got = worldPrism(part, type);
    expectOutline(got.outline, L_SHAPE.map(([x, y]) => [x + 1000, y + 2000]));
    expect([got.bottom, got.top]).toEqual([300, 3000]);
    expect(type.definition.symbol).toEqual([{ kind: "polyline", points: (type.definition.geometry[0] as { profile: unknown }).profile, closed: true }]);
    expect(plan.report.stayLinked).toBe(0);
  });

  it("an outline drawn clockwise (as a mirrored copy runs) comes in the same, stored counter-clockwise", () => {
    const t = start();
    proxy(t, [0, 0, 0], t.body([t.extrude(t.polygon([...L_SHAPE].reverse()), 1000)]));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectOutline(worldPrism(part, type).outline, L_SHAPE);
  });

  it("an extrusion pushed downward from an upside-down placement stands where it was", () => {
    const t = start();
    proxy(t, [0, 0, 2400], t.body([t.extrude(t.polygon(L_SHAPE), 2400)]), [0, 0, -1], [1, 0, 0]);
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    const got = worldPrism(part, type);
    // Upside down the plan is mirrored across x: y runs the other way.
    expectOutline(got.outline, L_SHAPE.map(([x, y]) => [x, -y]));
    expect([got.bottom, got.top]).toEqual([0, 2400]);
  });

  it("a member with a round profile comes in as an upright cylinder, keeping its class", () => {
    const t = start();
    placed(t, "IFCMEMBER", [500, 700, 100], undefined, undefined, t.body([t.extrude(t.circle(40), 2000)]), ".POST.");
    const plan = importIfc(t.text(), opts);
    const { part, type } = onlyPart(plan);
    expect(type.definition.geometry).toEqual([{ kind: "cylinder", center: [0, 0, 1000], radius: 40, height: 2000, axis: "z" }]);
    expect(type.definition.symbol).toEqual([{ kind: "circle", center: [0, 0], radius: 40 }]);
    expect([part.position.x, part.position.y, part.offsetMm]).toEqual([500, 700, 100]);
    expect(type.definition.source).toMatchObject({ kind: "ifc", entity: "IfcMember", exportClass: { occurrence: "POST" } });
  });

  it("a triangular prism written as a faceted brep with whole-outline faces comes in", () => {
    const t = start();
    const tri: P[] = [[0, 0], [900, 0], [300, 400]];
    proxy(t, [100, 100, 0], brep(t, prismFaces(tri, 0, 750)));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    const got = worldPrism(part, type);
    expectOutline(got.outline, tri.map(([x, y]) => [x + 100, y + 100]));
    expect([got.bottom, got.top]).toEqual([0, 750]);
  });

  it("a hexagonal prism written as triangles, its top and bottom fanned and its sides split, comes in", () => {
    const t = start();
    const hex: P[] = [[0, 0], [400, 0], [600, 300], [400, 600], [0, 600], [-200, 300]];
    proxy(t, [0, 0, 0], triangulatedPrism(t, hex, 0, 450));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectOutline(worldPrism(part, type).outline, hex);
  });

  it("a prism in feet, turned 30 degrees, 10 km from the origin keeps its outline to a millionth of a millimetre", () => {
    const t = start("ft");
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    // An L of 2 x 1 ft legs, 0.5 ft wide, 8 ft tall, at about 10 km east and north.
    const outline: P[] = [[0, 0], [2, 0], [2, 0.5], [0.5, 0.5], [0.5, 1], [0, 1]];
    proxy(t, [32808.4, 32808.4, 1], t.body([t.extrude(t.polygon(outline), 8)]), [0, 0, 1], [c, s, 0]);
    const plan = importIfc(t.text(), opts);
    const { part, type } = onlyPart(plan);
    const ft = 304.8;
    const world = outline.map(([x, y]): P => [32808.4 * ft + (x * c - y * s) * ft, 32808.4 * ft + (x * s + y * c) * ft]);
    const got = worldPrism(part, type);
    expectOutline(got.outline, world, 5);
    expect(got.bottom).toBeCloseTo(ft, 6);
    expect(got.top).toBeCloseTo(9 * ft, 6);
    expect(part.rotationDeg).toBeCloseTo(30, 9);
  });

  it("copies of one type, turned alike or differently, share a part type when their outlines sit alike", () => {
    const t = start();
    const body = t.body([t.extrude(t.polygon(L_SHAPE), 1000)]);
    const ids = [0, 30, 90, 200].map((deg, i) => {
      const a = (deg * Math.PI) / 180;
      return placed(t, "IFCBUILDINGELEMENTPROXY", [5000 * i, 0, 0], [0, 0, 1], [Math.cos(a), Math.sin(a), 0], body, "$", `C${i}`);
    });
    t.type("IFCBUILDINGELEMENTPROXYTYPE", "Bracket", ids, "NOTDEFINED");
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toHaveLength(4);
    expect(ofKind(plan.records, "part_type")).toHaveLength(1);
  });

  it("straight runs drawn with extra corners on them, past 64 points, come in as the corners that matter", () => {
    const t = start();
    // A square whose sides are each drawn as 20 pieces: 80 points, 4 corners.
    const side = (from: P, to: P) => Array.from({ length: 20 }, (_, i): P => [from[0] + ((to[0] - from[0]) * i) / 20, from[1] + ((to[1] - from[1]) * i) / 20]);
    const square: P[] = [...side([0, 0], [1000, 0]), ...side([1000, 0], [1000, 1000]), ...side([1000, 1000], [0, 1000]), ...side([0, 1000], [0, 0])];
    // A box is caught first: give it a fifth corner so it is a prism.
    const pentagon = [...square.slice(0, 40), [1000, 1000] as P, [500, 1400] as P, ...square.slice(60)];
    proxy(t, [0, 0, 0], t.body([t.extrude(t.polygon(pentagon), 500)]));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectOutline(worldPrism(part, type).outline, [[0, 0], [1000, 0], [1000, 1000], [500, 1400], [0, 1000]]);
  });

  it("a very thin plate (1 mm) and a very large slab-like block (120 m) come in at their size", () => {
    const t = start();
    const thin: P[] = [[0, 0], [2000, 0], [2000, 1], [1000, 1.5], [0, 1]];
    const big: P[] = [[0, 0], [120000, 0], [120000, 80000], [60000, 100000], [0, 80000]];
    proxy(t, [0, 0, 0], t.body([t.extrude(t.polygon(thin), 1)]));
    proxy(t, [0, 10000, 0], t.body([t.extrude(t.polygon(big), 300)]));
    const plan = importIfc(t.text(), opts);
    expect(plan.report.stayLinked).toBe(0);
    const parts = ofKind(plan.records, "part");
    const types = ofKind(plan.records, "part_type");
    const outlines = parts.map((p) => worldPrism(p, types.find((ty) => ty.id === p.typeId)!).outline);
    expectOutline(outlines[0]!, thin);
    expectOutline(outlines[1]!, big.map(([x, y]) => [x, y + 10000]));
  });

  it("a mapped copy scaled evenly comes in at the scaled outline", () => {
    const t = start();
    const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${t.add("IFCSHAPEREPRESENTATION", `$,'Body','SweptSolid',(#${t.extrude(t.polygon(L_SHAPE), 500)})`)}`);
    const op = t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3D", `$,$,#${t.pt(0, 0, 0)},2.,$`);
    proxy(t, [0, 0, 0], t.body([t.add("IFCMAPPEDITEM", `#${map},#${op}`)], "Body", "MappedRepresentation"));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    const got = worldPrism(part, type);
    expectOutline(got.outline, L_SHAPE.map(([x, y]) => [2 * x, 2 * y]));
    expect(got.top).toBeCloseTo(1000, 6);
  });
});

describe("importIfc: what isn't exactly an upright prism or cylinder stays linked", () => {
  const linked = (build: (t: IfcText) => void, reason: string) => {
    const t = start();
    build(t);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([{ reason, count: 1 }]);
  };

  it("an outline with a hole", () => linked((t) => {
    const outer = [...L_SHAPE, L_SHAPE[0]!].map(([x, y]) => `#${t.pt(x, y)}`);
    const inner = [[50, 50], [150, 50], [150, 150], [50, 150], [50, 50]].map(([x, y]) => `#${t.pt(x!, y!)}`);
    const profile = t.add("IFCARBITRARYPROFILEDEFWITHVOIDS", `.AREA.,$,#${t.add("IFCPOLYLINE", `(${outer.join(",")})`)},(#${t.add("IFCPOLYLINE", `(${inner.join(",")})`)})`);
    proxy(t, [0, 0, 0], t.body([t.extrude(profile, 1000)]));
  }, only("an outline with holes")));

  it.each([
    ["IFCCARTESIANPOINTLIST3D", "((0.,0.,0.),(600.,0.,0.),(600.,250.,80.),(0.,500.,0.))", "(IFCLINEINDEX((1,2,3,4,1)))"],
    ["IFCCARTESIANPOINTLIST2D", "((0.,0.),(600.,$),(600.,250.),(0.,500.),(0.,0.))", "$"],
  ])("never projects an unverified %s into a solid", (kind, coords, segments) => linked((t) => {
    const pts = t.add(kind, coords);
    const curve = t.add("IFCINDEXEDPOLYCURVE", `#${pts},${segments},.F.`);
    proxy(t, [0, 0, 0], t.body([t.extrude(t.add("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,$,#${curve}`), 1000)]));
  }, NOT_EXACT));

  it("an outline with an arc in it", () => linked((t) => {
    const pts = t.add("IFCCARTESIANPOINTLIST2D", "((0.,0.),(600.,0.),(600.,300.),(300.,500.),(0.,300.))");
    const curve = t.add("IFCINDEXEDPOLYCURVE", `#${pts},(IFCLINEINDEX((1,2,3)),IFCARCINDEX((3,4,5)),IFCLINEINDEX((5,1))),.F.`);
    proxy(t, [0, 0, 0], t.body([t.extrude(t.add("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,$,#${curve}`), 1000)]));
  }, "its shape is a curved outline"));

  it("an outline that crosses itself (a bow tie)", () => linked((t) => {
    proxy(t, [0, 0, 0], t.body([t.extrude(t.polygon([[0, 0], [600, 400], [600, 0], [0, 400]]), 1000)]));
  }, NOT_EXACT));

  it("an outline that runs through one corner twice (two squares touching at a corner)", () => linked((t) => {
    proxy(t, [0, 0, 0], t.body([t.extrude(t.polygon([[0, 0], [300, 0], [300, 300], [600, 300], [600, 600], [300, 600], [300, 300], [0, 300]]), 1000)]));
  }, NOT_EXACT));

  it("an extrusion pushed level, but at a slant to its own outline", () => linked((t) => {
    proxy(t, [0, 0, 0], t.body([t.extrude(t.polygon(L_SHAPE), 1000, null, [0, 0.1, 1])]), [1, 0, 0], [0, 0, 1]);
  }, "it is a prism pushed level but at a slant to its own outline, and a generic model here lies level only square across"));

  it("a cylinder lying on its side", () => linked((t) => {
    proxy(t, [0, 0, 0], t.body([t.extrude(t.circle(50), 1000)]), [1, 0, 0], [0, 0, 1]);
  }, "it is a cylinder lying on its side, and a generic model here only stands a cylinder upright"));

  it("a member lying level, left for steel framing", () => linked((t) => {
    placed(t, "IFCMEMBER", [0, 0, 3000], [1, 0, 0], [0, 0, 1], t.body([t.extrude(t.polygon(L_SHAPE), 4000)]), ".MEMBER.");
  }, "it is a beam, column or member lying on its side, and a generic model here keeps those only upright"));

  it("an extrusion pushed at a slant", () => linked((t) => {
    proxy(t, [0, 0, 0], t.body([t.extrude(t.polygon(L_SHAPE), 1000, null, [0.1, 0, 1])]));
  }, TILTED));

  it("a cylinder tilted in its placement", () => linked((t) => {
    proxy(t, [0, 0, 0], t.body([t.extrude(t.circle(50), 1000)]), [0, 0.01, 1], [1, 0, 0]);
  }, TILTED));

  it("an outline of more than 64 real corners", () => linked((t) => {
    const star = Array.from({ length: 70 }, (_, i): P => {
      const r = i % 2 ? 300 : 500, a = (i * Math.PI) / 35;
      return [Math.round(r * Math.cos(a) * 1000) / 1000, Math.round(r * Math.sin(a) * 1000) / 1000];
    });
    proxy(t, [0, 0, 0], t.body([t.extrude(t.polygon(star), 1000)]));
  }, TOO_MANY));

  it("a hollow round section", () => linked((t) => {
    const ring = t.add("IFCCIRCLEHOLLOWPROFILEDEF", `.AREA.,$,#${t.axis2([0, 0])},50.,5.`);
    proxy(t, [0, 0, 0], t.body([t.extrude(ring, 1000)]));
  }, NOT_EXACT));

  it("a round section mapped with an uneven scale (an ellipse)", () => linked((t) => {
    const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0, 0, 0])},#${t.add("IFCSHAPEREPRESENTATION", `$,'Body','SweptSolid',(#${t.extrude(t.circle(50), 500)})`)}`);
    const op = t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM", `$,$,#${t.pt(0, 0, 0)},2.,$,1.,1.`);
    proxy(t, [0, 0, 0], t.body([t.add("IFCMAPPEDITEM", `#${map},#${op}`)], "Body", "MappedRepresentation"));
  }, only("a circle scaled unevenly (an ellipse)")));

  it("faces with the top missing", () => linked((t) => {
    const [bottom, , ...sides] = prismFaces(L_SHAPE, 0, 1000);
    proxy(t, [0, 0, 0], brep(t, [bottom!, ...sides]));
  }, only("a mesh")));

  it("faces with one side turned inward", () => linked((t) => {
    const faces = prismFaces(L_SHAPE, 0, 1000);
    faces[3] = [...faces[3]!].reverse();
    proxy(t, [0, 0, 0], brep(t, faces));
  }, only("a mesh")));

  it("faces whose top is a different outline from its bottom (a notch through the top only)", () => linked((t) => {
    const faces = prismFaces(L_SHAPE, 0, 1000);
    faces[1] = [[0, 0, 1000], [600, 0, 1000], [600, 200, 1000], [0, 500, 1000]];
    proxy(t, [0, 0, 0], brep(t, faces));
  }, only("a mesh")));

  it("faces of a prism with a step in its top (a corner at a third height)", () => linked((t) => {
    const faces = prismFaces(L_SHAPE, 0, 1000);
    faces[2] = [[0, 0, 0], [600, 0, 0], [600, 0, 600], [0, 0, 1000]];
    proxy(t, [0, 0, 0], brep(t, faces));
  }, only("a mesh")));

  it("a prism with an opening cut into it", () => linked((t) => {
    const host = proxy(t, [0, 0, 0], t.body([t.extrude(t.polygon(L_SHAPE), 1000)]));
    const cut = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Hole',$,$,#${t.place(null, t.axis3([50, 50, 0]))},#${t.body([t.extrude(t.rect(50, 50), 1000)])},$,$`);
    t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${host},#${cut}`);
  }, "it has separate openings or projections a generic model cannot keep"));
});

describe("exportIfc: an imported prism or cylinder is written as itself and comes back the same", () => {
  const roundTrip = (build: (t: IfcText) => void) => {
    const t = start();
    build(t);
    const plan = importIfc(t.text(), opts);
    const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const out = exportIfc({ model, project, timeStamp });
    expect(danglingReferences(readStep(out.text))).toEqual([]);
    const again = importIfc(out.text, opts);
    return { plan, out, again };
  };

  it("an L-shaped prism is written as its outline pushed up, and imports again at the same outline", () => {
    const { plan, out, again } = roundTrip((t) => proxy(t, [1000, 2000, 300], t.body([t.extrude(t.polygon(L_SHAPE), 2700)]), [0, 0, 1], [0, 1, 0]));
    expect(out.text).toMatch(/IFCARBITRARYCLOSEDPROFILEDEF/);
    expect(out.text).not.toMatch(/IFCRECTANGLEPROFILEDEF/);
    const first = onlyPart(plan), second = onlyPart(again);
    const [a, b] = [worldPrism(first.part, first.type), worldPrism(second.part, second.type)];
    expectOutline(b.outline, a.outline.map(([x, y]) => [x!, y!]));
    expect(b.bottom).toBeCloseTo(a.bottom, 6);
    expect(b.top).toBeCloseTo(a.top, 6);
    expect(again.report.stayLinked).toBe(0);
  });

  it("a cylinder is written as a circle pushed up, keeping its class, and imports again the same", () => {
    const { plan, out, again } = roundTrip((t) => placed(t, "IFCMEMBER", [500, 700, 100], undefined, undefined, t.body([t.extrude(t.circle(40), 2000)]), ".POST."));
    expect(out.text).toMatch(/IFCCIRCLEPROFILEDEF/);
    expect(out.text).toMatch(/IFCMEMBER\(/);
    const first = onlyPart(plan), second = onlyPart(again);
    expect(second.type.definition.geometry).toEqual(first.type.definition.geometry);
    expect([second.part.position.x, second.part.position.y, second.part.offsetMm]).toEqual([first.part.position.x, first.part.position.y, first.part.offsetMm]);
    const back = readIfcSource(out.text, opts).products.find((p) => p.entity === "IfcMember");
    expect(back?.predefinedType).toBe("POST");
  });

  it("a sleeper (IfcTrackElement) shaped as a prism keeps its class, its type and its outline through export", () => {
    const t = start();
    const trapezoid: P[] = [[0, 0], [2600, 0], [2500, 220], [100, 220]];
    const id = placed(t, "IFCTRACKELEMENT", [0, 5000, 0], undefined, undefined, t.body([t.extrude(t.polygon(trapezoid), 160)]));
    t.type("IFCTRACKELEMENTTYPE", "Concrete sleeper", [id], "SLEEPER");
    const text = t.text().replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('IFC4X3_ADD2'))");
    const plan = importIfc(text, opts);
    const first = onlyPart(plan);
    expect(first.type.definition.source).toMatchObject({ kind: "ifc", entity: "IfcTrackElement", exportClass: { occurrence: null, type: "SLEEPER" } });
    const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const out = exportIfc({ model, project, timeStamp });
    expect(danglingReferences(readStep(out.text))).toEqual([]);
    expect(out.text).toMatch(/IFCTRACKELEMENTTYPE\([^;]*\.SLEEPER\.\);/);
    expect(out.text).toMatch(/IFCARBITRARYCLOSEDPROFILEDEF/);
    expect(readIfcSource(out.text, opts).products.find((p) => p.entity === "IfcTrackElement")).toMatchObject({ predefinedType: "SLEEPER", typeName: "Concrete sleeper" });
    const second = onlyPart(importIfc(out.text, opts));
    const [a, b] = [worldPrism(first.part, first.type), worldPrism(second.part, second.type)];
    expectOutline(b.outline, a.outline.map(([x, y]) => [x!, y!]));
    expect([b.bottom, b.top]).toEqual([a.bottom, a.top]);
  });

  it("a prism in feet far from the origin round-trips to a millionth of a millimetre", () => {
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const { plan, again } = roundTrip((t) => proxy(t, [10000000, -3000000, 0], t.body([t.extrude(t.polygon(L_SHAPE), 1000)]), [0, 0, 1], [c, s, 0]));
    const first = onlyPart(plan), second = onlyPart(again);
    const [a, b] = [worldPrism(first.part, first.type), worldPrism(second.part, second.type)];
    expectOutline(b.outline, a.outline.map(([x, y]) => [x!, y!]));
  });
});

/** A placement's frame: x, y = z × x and z, as unit vectors. */
function frame(z: V, x: V): [V, V, V] {
  const u = (v: V): V => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };
  const [zz, xx] = [u(z), u(x)];
  return [xx, [zz[1] * xx[2] - zz[2] * xx[1], zz[2] * xx[0] - zz[0] * xx[2], zz[0] * xx[1] - zz[1] * xx[0]], zz];
}

/** The world corners of `outline` pushed `depth` along a placement's z, at `at` with axes `z` and `x`. */
function fileCorners(outline: readonly P[], depth: number, at: V, z: V, x: V): string[] {
  const [ex, ey, ez] = frame(z, x);
  return keys([0, depth].flatMap((w) => outline.map(([u, v]): V => [0, 1, 2].map((k) => at[k]! + u * ex[k]! + v * ey[k]! + w * ez[k]!) as unknown as V)));
}

/** A lying part's world corners, as it draws: its type's extrusion stood on its side, (x, y, z) -> (-z, y, x), turned and placed. */
function partCorners(part: PartInstance, type: PartTypeElement): string[] {
  expect(part.mount).toBe("on_side");
  const [solid, ...more] = type.definition.geometry;
  expect(more).toEqual([]);
  if (solid?.kind !== "extrusion") throw new Error(`expected an extrusion, got ${solid?.kind}`);
  const a = (part.rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return keys([mm(solid.z), mm(solid.z) + mm(solid.height)].flatMap((h) => solid.profile.map(([u, v]): V => {
    const [lx, ly, lz] = [-h, mm(v), mm(u)];
    return [part.position.x + lx * c - ly * s, part.position.y + lx * s + ly * c, part.offsetMm + lz];
  })));
}

const keys = (pts: readonly V[]): string[] => pts.map((p) => p.map((n) => (Math.round(n * 1e4) / 1e4 + 0).toFixed(4)).join(",")).sort();

describe("importIfc: a right prism lying level comes in as a part stood on its side", () => {
  it.each<[string, V, V]>([
    ["along x", [1, 0, 0], [0, 0, 1]],
    ["along a level turn of 30 degrees, its outline turned in its plane", [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0], [-0.6 * Math.sin(Math.PI / 6), 0.6 * Math.cos(Math.PI / 6), 0.8]],
    ["pushed back the other way (its z axis west)", [-1, 0, 0], [0, 1, 0]],
  ])("an L-shaped extrusion lying %s, every corner where the file has it", (_what, z, x) => {
    const t = start();
    const at: V = [1000, 2000, 300];
    proxy(t, at, t.body([t.extrude(t.polygon(L_SHAPE), 2700)]), z, x);
    const plan = importIfc(t.text(), opts);
    const { part, type } = onlyPart(plan);
    expect(partCorners(part, type)).toEqual(fileCorners(L_SHAPE, 2700, at, z, x));
    expect(plan.report.stayLinked).toBe(0);
  });

  it("from faces: a sleeper (a trapezoid lying level), every face checked", () => {
    const SLEEPER: readonly P[] = [[-130, 0], [130, 0], [110, 180], [-110, 180]];
    const t = start();
    // Upright faces laid down along y: (across, up, along) -> (x, z, y) is a turn when across is -x.
    const faces = prismFaces(SLEEPER, 0, 2600).map((f) => f.map(([u, v, w]): V => [5000 - u, 7000 + w, 250 + v]));
    proxy(t, [0, 0, 0], brep(t, faces));
    const plan = importIfc(t.text(), opts);
    const { part, type } = onlyPart(plan);
    expect(partCorners(part, type)).toEqual(keys(faces.flat().filter((p, i, all) => all.findIndex((q) => q.join() === p.join()) === i)));
  });

  it("from faces with one face missing, it stays linked", () => {
    const SLEEPER: readonly P[] = [[-130, 0], [130, 0], [110, 180], [-110, 180]];
    const t = start();
    const faces = prismFaces(SLEEPER, 0, 2600).map((f) => f.map(([u, v, w]): V => [-u, w, v]));
    proxy(t, [0, 0, 0], brep(t, faces.slice(0, -1)));
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([{ reason: only("a mesh"), count: 1 }]);
  });
});

describe("exportIfc: a lying prism is written lying and comes back the same", () => {
  it("an L lying at a level turn comes back at the same size and place, the same type, on its side, not as a box", () => {
    const t = start();
    const [z, x]: [V, V] = [[Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0], [0, 0, 1]];
    proxy(t, [1000, 2000, 300], t.body([t.extrude(t.polygon(L_SHAPE), 2700)]), z, x);
    const plan = importIfc(t.text(), opts);
    const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const out = exportIfc({ model, project, timeStamp });
    expect(danglingReferences(readStep(out.text))).toEqual([]);
    expect(out.text).not.toMatch(/IFCRECTANGLEPROFILEDEF/);
    const again = importIfc(out.text, opts);
    const first = onlyPart(plan), second = onlyPart(again);
    expect(partCorners(second.part, second.type)).toEqual(partCorners(first.part, first.type));
    expect(second.type.definition.geometry).toEqual(first.type.definition.geometry);
    expect(second.part.mount).toBe("on_side");
    expect(second.type.definition.source).toEqual(first.type.definition.source);
    expect(again.report.stayLinked).toBe(0);
  });
});
