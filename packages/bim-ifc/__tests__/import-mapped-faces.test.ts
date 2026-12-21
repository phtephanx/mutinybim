/**
 * @jest-environment node
 *
 * Many tools draw a copy of a shape through a map (`IfcMappedItem`): one shape, placed by an operator for each copy.
 * The importer read a box, prism or cylinder through a map only when the shape was an extrusion, so a copy drawn as
 * faces (a faceted brep, a surface model, a triangulated or polygonal face set) stayed linked. Now such a copy
 * comes in when the operator only turns and moves it: its faces are placed by the operator and the product, and the
 * kernel checks every one, as for faces drawn directly. Any other operator (a scale, a mirror, a shear, a
 * non-uniform one), a map whose own origin moves it, or a map of a map stays linked as before, with the same reason.
 *
 * Fails on main: every copy below that comes in stays linked.
 */
import { componentBaseMm, landImport, withUpgradePolicy, type BimElement, type Component, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, importIfc, readStep } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "mapped", sourceId: "v1", label: "Other tool", disciplines: ["architecture"] };
const project = { id: "p", name: "Mapped faces" };
const timeStamp = "2026-12-18T00:00:00";

const ofKind = <K extends BimElement["kind"]>(els: readonly BimElement[], kind: K) => els.filter((e): e is Extract<BimElement, { kind: K }> => e.kind === kind);

type V = readonly [number, number, number];
type P = readonly [number, number];

function start(units: "mm" | "ft" = "mm"): IfcText {
  const t = IfcText.start(units);
  t.storey("Level 1", 0);
  return t;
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

const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** A closed faceted brep of the faces given (an item, not a body). */
function brep(t: IfcText, faces: readonly (readonly V[])[]): number {
  const ids = faces.map((corners) => {
    const loop = t.add("IFCPOLYLOOP", `(${corners.map((c) => `#${t.pt(...c)}`).join(",")})`);
    return t.add("IFCFACE", `(#${t.add("IFCFACEOUTERBOUND", `#${loop},.T.`)})`);
  });
  return t.add("IFCFACETEDBREP", `#${t.add("IFCCLOSEDSHELL", `(${ids.map((i) => `#${i}`).join(",")})`)}`);
}

/** A closed triangulated face set of the upright prism of `outline` (an item). */
function triangulated(t: IfcText, outline: readonly P[], z0: number, z1: number): number {
  const n = outline.length;
  const coords = [...outline.map(([x, y]) => `(${x}.,${y}.,${z0}.)`), ...outline.map(([x, y]) => `(${x}.,${y}.,${z1}.)`)];
  const tris: number[][] = [];
  for (let i = 1; i + 1 < n; i++) tris.push([1, i + 2, i + 1], [n + 1, n + i + 1, n + i + 2]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push([i + 1, j + 1, n + j + 1], [i + 1, n + j + 1, n + i + 1]);
  }
  const list = t.add("IFCCARTESIANPOINTLIST3D", `(${coords.join(",")}),$`);
  return t.add("IFCTRIANGULATEDFACESET", `#${list},$,.T.,(${tris.map((tri) => `(${tri.join(",")})`).join(",")}),$`);
}

/** A map of `item`, with its own origin `origin` (default: none). */
const mapOf = (t: IfcText, item: number, origin: V = [0, 0, 0]): number =>
  t.add("IFCREPRESENTATIONMAP", `#${t.axis3(origin)},#${t.add("IFCSHAPEREPRESENTATION", `#${t.context},'Body','Brep',(#${item})`)}`);

/** A body drawing `map` through an operator of `entity` with STEP arguments `args`. */
function mappedBody(t: IfcText, map: number, args: string, entity = "IFCCARTESIANTRANSFORMATIONOPERATOR3D"): number {
  const op = t.add(entity, args);
  return t.body([t.add("IFCMAPPEDITEM", `#${map},#${op}`)], "Body", "MappedRepresentation");
}

/** Operator arguments that turn by `deg` about the vertical and move to `at`. */
function turnArgs(t: IfcText, deg: number, at: V): string {
  const a = (deg * Math.PI) / 180;
  return `#${t.dir(Math.cos(a), Math.sin(a), 0)},#${t.dir(-Math.sin(a), Math.cos(a), 0)},#${t.pt(...at)},$,#${t.dir(0, 0, 1)}`;
}

const proxy = (t: IfcText, at: V, body: number, tag = "X-1") => t.product("Level 1", "IFCBUILDINGELEMENTPROXY", "Thing", at, body, "$", { tag });

const mm = (d: unknown): number => {
  if (typeof d !== "number") throw new Error("expected a number");
  return d;
};

/** The world corners of the box a part stores. */
function worldCorners(part: PartInstance, type: PartTypeElement): V[] {
  const box = type.definition.geometry[0];
  if (box?.kind !== "box") throw new Error(`expected a box, got ${box?.kind}`);
  const a = (part.rotationDeg * Math.PI) / 180;
  const [cx, cy, cz] = box.center.map(mm), [dx, dy, dz] = box.size.map(mm);
  const out: V[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const u = cx! + (sx * dx!) / 2, v = cy! + (sy * dy!) / 2, w = cz! + (sz * dz!) / 2;
    out.push([part.position.x + u * Math.cos(a) - v * Math.sin(a), part.position.y + u * Math.sin(a) + v * Math.cos(a), part.offsetMm + w]);
  }
  return out;
}

/** The corners of the box `x0..x1, y0..y1, z0..z1` turned by `deg` about the vertical and moved by `at`. */
function placedCorners(lo: V, hi: V, deg: number, at: V): V[] {
  const a = (deg * Math.PI) / 180;
  const out: V[] = [];
  for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) {
    out.push([at[0] + x * Math.cos(a) - y * Math.sin(a), at[1] + x * Math.sin(a) + y * Math.cos(a), at[2] + z]);
  }
  return out;
}

/** That two sets of corners are the same points, in any order, to `digits`. */
function expectSameCorners(got: readonly V[], want: readonly V[], digits = 6): void {
  expect(got).toHaveLength(want.length);
  const tol = 0.5 * 10 ** -digits;
  for (const w of want) {
    const hit = got.find((g) => g.every((c, i) => Math.abs(c - w[i]!) <= tol));
    if (!hit) throw new Error(`no corner at ${w.join(", ")} among ${JSON.stringify(got)}`);
  }
}

function onlyPart(plan: ReturnType<typeof importIfc>): { part: PartInstance; type: PartTypeElement } {
  const parts = ofKind(plan.records, "part");
  const types = ofKind(plan.records, "part_type");
  expect(parts).toHaveLength(1);
  expect(types).toHaveLength(1);
  return { part: parts[0] as PartInstance, type: types[0] as PartTypeElement };
}

const linkedReasons = (plan: ReturnType<typeof importIfc>) => plan.report.classes.flatMap((c) => c.linked ?? []);

const BOX_LO: V = [0, 0, 0], BOX_HI: V = [600, 200, 1000];
const boxItem = (t: IfcText) => brep(t, prismFaces(rect(0, 0, 600, 200), 0, 1000));

describe("importIfc: a shape drawn as faces through a map that only turns and moves it", () => {
  it("comes in at the place and turn the map and the product give it", () => {
    const t = start();
    proxy(t, [5000, 0, 0], mappedBody(t, mapOf(t, boxItem(t)), turnArgs(t, 30, [1000, 2000, 300])));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectSameCorners(worldCorners(part, type), placedCorners(BOX_LO, BOX_HI, 30, [6000, 2000, 300]));
  });

  it("with an operator that only moves it (no axes given)", () => {
    const t = start();
    proxy(t, [0, 0, 0], mappedBody(t, mapOf(t, boxItem(t)), `$,$,#${t.pt(-250, 400, 0)},1.,$`));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectSameCorners(worldCorners(part, type), placedCorners(BOX_LO, BOX_HI, 0, [-250, 400, 0]));
  });

  it("as a triangulated face set turned a quarter round", () => {
    const t = start();
    proxy(t, [0, 0, 0], mappedBody(t, mapOf(t, triangulated(t, rect(0, 0, 600, 200), 0, 1000)), turnArgs(t, 90, [100, 0, 0])));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectSameCorners(worldCorners(part, type), placedCorners(BOX_LO, BOX_HI, 90, [100, 0, 0]));
  });

  it("an L-shaped prism comes in as that prism", () => {
    const t = start();
    const L: P[] = [[0, 0], [600, 0], [600, 200], [200, 200], [200, 500], [0, 500]];
    proxy(t, [0, 0, 0], mappedBody(t, mapOf(t, brep(t, prismFaces(L, 0, 900))), turnArgs(t, 45, [1000, 0, 0])));
    const { type } = onlyPart(importIfc(t.text(), opts));
    expect(type.definition.geometry.map((g) => g.kind)).toEqual(["extrusion"]);
  });

  it("copies of one map placed alike share one type", () => {
    const t = start();
    const map = mapOf(t, boxItem(t));
    const ids = [0, 1, 2].map((i) => proxy(t, [3000 * i, 0, 0], mappedBody(t, map, turnArgs(t, 30, [0, 0, 0])), `X-${i}`));
    t.type("IFCBUILDINGELEMENTPROXYTYPE", "Block", ids);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toHaveLength(3);
    expect(ofKind(plan.records, "part_type")).toHaveLength(1);
  });

  it("in a file in feet, at its size in millimetres", () => {
    const t = start("ft");
    proxy(t, [0, 0, 0], mappedBody(t, mapOf(t, brep(t, prismFaces(rect(0, 0, 2, 1), 0, 3))), turnArgs(t, 60, [10, 0, 0])));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    const ft = 304.8;
    expectSameCorners(worldCorners(part, type), placedCorners([0, 0, 0], [2 * ft, ft, 3 * ft], 60, [10 * ft, 0, 0]), 4);
  });

  it("far from the origin, turned at an odd angle", () => {
    const t = start();
    proxy(t, [431234570, 128765430, 0], mappedBody(t, mapOf(t, boxItem(t)), turnArgs(t, 17, [1234.5, -678.9, 0])));
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expectSameCorners(worldCorners(part, type), placedCorners(BOX_LO, BOX_HI, 17, [431234570 + 1234.5, 128765430 - 678.9, 0]), 3);
  });

  it("writes it back, and it comes in again at the same place", () => {
    const t = start();
    proxy(t, [5000, 0, 0], mappedBody(t, mapOf(t, boxItem(t)), turnArgs(t, 30, [1000, 2000, 300])));
    const plan = importIfc(t.text(), opts);
    const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const out = exportIfc({ model, project, timeStamp });
    expect(danglingReferences(readStep(out.text))).toEqual([]);
    const again = importIfc(out.text, opts);
    expect(again.report.stayLinked).toBe(0);
    const first = onlyPart(plan), second = onlyPart(again);
    expectSameCorners(worldCorners(second.part, second.type), worldCorners(first.part, first.type), 6);
  });
});

describe("importIfc: furniture drawn as faces through a map", () => {
  it("comes in at its height, standing where its body stands", () => {
    const t = start();
    const cabinet = mapOf(t, brep(t, prismFaces(rect(0, 0, 1200, 350), 0, 700)));
    // On the floor, and a wall cabinet the map lifts 1,400 mm, both turned a quarter round.
    t.product("Level 1", "IFCFURNISHINGELEMENT", "Floor cabinet", [0, 0, 0], mappedBody(t, cabinet, turnArgs(t, 90, [0, 0, 0])));
    t.product("Level 1", "IFCFURNISHINGELEMENT", "Wall cabinet", [3000, 0, 0], mappedBody(t, cabinet, turnArgs(t, 90, [0, 0, 1400])));
    const plan = importIfc(t.text(), opts);
    const byName = (name: string): Component => {
      const c = plan.records.find((r): r is Component => r.kind === "component" && r.typeName === name);
      if (!c) throw new Error(`no component ${name}: ${JSON.stringify(linkedReasons(plan))}`);
      return c;
    };
    expect(byName("Floor cabinet")).toMatchObject({ category: "furniture", height: 700 });
    expect(componentBaseMm(byName("Floor cabinet"))).toBe(0);
    expect(byName("Wall cabinet")).toMatchObject({ height: 700 });
    expect(componentBaseMm(byName("Wall cabinet"))).toBe(1400);
  });
});

describe("importIfc: a map that does more than turn and move stays linked, as before", () => {
  /** The reason a proxy drawn through `body` stays linked with, and that nothing came in. */
  const linkedWith = (make: (t: IfcText) => number): unknown => {
    const t = start();
    proxy(t, [0, 0, 0], make(t));
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(plan.report.stayLinked).toBe(1);
    return linkedReasons(plan);
  };
  const MESH = [{ reason: "its shape is a mesh, and a generic model here can only be a box, upright prism or cylinder", count: 1 }];

  it("a scaled map", () => {
    expect(linkedWith((t) => mappedBody(t, mapOf(t, boxItem(t)), `$,$,#${t.pt(0, 0, 0)},2.,$`))).toEqual(MESH);
  });

  it("a non-uniform map, even at a scale of 1", () => {
    expect(linkedWith((t) => mappedBody(t, mapOf(t, boxItem(t)), `$,$,#${t.pt(0, 0, 0)},1.,$,1.,1.`, "IFCCARTESIANTRANSFORMATIONOPERATOR3DNONUNIFORM"))).toEqual(MESH);
  });

  it("a mirrored map", () => {
    expect(linkedWith((t) => mappedBody(t, mapOf(t, boxItem(t)), `#${t.dir(-1, 0, 0)},$,#${t.pt(0, 0, 0)},$,$`))).toEqual(MESH);
    expect(linkedWith((t) => mappedBody(t, mapOf(t, boxItem(t)), `$,$,#${t.pt(0, 0, 0)},$,#${t.dir(0, 0, -1)}`))).toEqual(MESH);
  });

  it("a sheared map", () => {
    expect(linkedWith((t) => mappedBody(t, mapOf(t, boxItem(t)), `#${t.dir(1, 0, 0)},#${t.dir(0.6, 0.8, 0)},#${t.pt(0, 0, 0)},$,#${t.dir(0, 0, 1)}`))).toEqual(MESH);
  });

  it("a map whose own origin moves it", () => {
    expect(linkedWith((t) => mappedBody(t, mapOf(t, boxItem(t), [100, 0, 0]), `$,$,#${t.pt(0, 0, 0)},$,$`))).toEqual(MESH);
  });

  it("a map of a map", () => {
    expect(linkedWith((t) => {
      const inner = t.add("IFCMAPPEDITEM", `#${mapOf(t, boxItem(t))},#${t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3D", `$,$,#${t.pt(0, 0, 0)},$,$`)}`);
      return mappedBody(t, mapOf(t, inner), `$,$,#${t.pt(0, 0, 0)},$,$`);
    })).toEqual(MESH);
  });
});
