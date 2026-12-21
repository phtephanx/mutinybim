/**
 * @jest-environment node
 *
 * A railing the file draws as several separate solids (posts, rails, balusters) comes in as one part of all its exact
 * pieces (#919): each piece an upright prism, a prism pushed along its own direction (a level or sloped rail, a raked
 * baluster) or a cylinder, every face checked. One piece that isn't one of those leaves the whole railing linked,
 * saying which: never half a railing. It keeps its GlobalId (so the linked original hides), its class and predefined
 * type, and is written back as an IfcRailing of the same pieces, which come in again the same.
 *
 * Fails on main: a railing of more than one solid stays linked ("the importer could not verify a matching box, upright
 * prism or cylinder").
 */
import { landImport, localBounds, lyingCorners, resolveGeometry, withUpgradePolicy, type BimElement, type PartInstance, type PartTypeElement, type ResolvedPrimitive } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, importIfc, readIfcSource, readStep } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "rail", sourceId: "v1", label: "Other tool", disciplines: ["architecture"] };
const project = { id: "p", name: "Railings" };
const timeStamp = "2026-12-18T00:00:00";

type V3 = readonly [number, number, number];
const ofKind = <K extends BimElement["kind"]>(els: readonly BimElement[], kind: K) => els.filter((e): e is Extract<BimElement, { kind: K }> => e.kind === kind);
const linkedReasons = (plan: ReturnType<typeof importIfc>) => plan.report.classes.flatMap((c) => c.linked ?? []);

function start(): IfcText {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  return t;
}

/** An upright post `w` square and `h` tall, its foot's middle at `at`. */
const post = (t: IfcText, at: V3, w: number, h: number) => t.extrude(t.rect(w, w), h, t.axis3(at));
/** A bar of section `w` × `h` (across, up) pushed `length` from `at` along `along` (a unit vector), its section's middle on that line. */
const bar = (t: IfcText, at: V3, along: V3, length: number, w: number, h: number) => {
  // The section's own x is level and square across the push; its y the rest of the frame.
  const plan = Math.hypot(along[0], along[1]);
  const x: V3 = plan > 0 ? [-along[1] / plan, along[0] / plan, 0] : [1, 0, 0];
  return t.extrude(t.rect(w, h), length, t.axis3(at, along, x));
};

function railing(t: IfcText, items: readonly number[], at: V3 = [1000, 2000, 0], axis?: V3, pre = "$"): number {
  return t.product("Level 1", "IFCRAILING", "Steel railing", at, t.body(items), pre, { tag: "R-1", ...(axis ? { axis } : {}) });
}

function onlyPart(plan: ReturnType<typeof importIfc>): { part: PartInstance; type: PartTypeElement } {
  const parts = ofKind(plan.records, "part");
  if (parts.length !== 1) throw new Error(`expected one part: ${JSON.stringify(linkedReasons(plan))}`);
  const types = ofKind(plan.records, "part_type");
  expect(types).toHaveLength(1);
  return { part: parts[0] as PartInstance, type: types[0] as PartTypeElement };
}

/** Every corner of a placed part's solids, in the host's frame, rounded to 0.001 mm and sorted. */
function worldCorners(part: PartInstance, type: PartTypeElement): string[] {
  const a = (part.rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const out: string[] = [];
  const add = (q: V3) => out.push([part.position.x + c * q[0] - s * q[1], part.position.y + s * q[0] + c * q[1], part.offsetMm + q[2]].map((n) => (Math.round(n * 1000) / 1000 + 0).toFixed(3)).join(","));
  for (const prim of resolveGeometry(type.definition, part.values)) {
    if (prim.kind === "lying_extrusion") lyingCorners(prim).forEach(add);
    else if (prim.kind === "extrusion") for (const z of [prim.z, prim.z + prim.height]) prim.profile.forEach((q) => add([q.x, q.y, z]));
    else throw new Error(`unexpected ${prim.kind}`);
  }
  return out.sort();
}

/** The corners of every extrusion the reader finds in the file's railing, the same way. */
function fileCorners(text: string): string[] {
  const product = readIfcSource(text, opts).products.find((p) => p.entity === "IfcRailing")!;
  const out: string[] = [];
  for (const piece of product.geometry.pieces ?? []) {
    for (const x of piece.extrusions) for (const q of [...x.base, ...x.base.map((b) => ({ x: b.x + x.along.x, y: b.y + x.along.y, z: b.z + x.along.z }))]) {
      out.push([q.x, q.y, q.z].map((n) => (Math.round(n * 1000) / 1000 + 0).toFixed(3)).join(","));
    }
  }
  return out.sort();
}

const kinds = (type: PartTypeElement) => type.definition.geometry.map((g) => g.kind);
const resolvedKinds = (type: PartTypeElement): ResolvedPrimitive["kind"][] => resolveGeometry(type.definition).map((g) => g.kind);

const roundTrip = (text: string) => {
  const plan = importIfc(text, opts);
  const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
  const out = exportIfc({ model, project, timeStamp });
  expect(danglingReferences(readStep(out.text))).toEqual([]);
  return { plan, out, again: importIfc(out.text, opts) };
};

describe("importIfc: a railing of several solids comes in as one part of its exact pieces", () => {
  /** Two 50 mm posts 1,100 tall 2 m apart, a 50 × 40 top rail on them, and three 20 mm balusters. */
  function straight(t: IfcText): number[] {
    return [
      post(t, [0, 0, 0], 50, 1100),
      post(t, [2000, 0, 0], 50, 1100),
      bar(t, [-25, 0, 1080], [1, 0, 0], 2050, 50, 40),
      ...[500, 1000, 1500].map((x) => post(t, [x, 0, 100], 20, 980)),
    ];
  }

  it("a straight railing of posts, a level rail and balusters comes in exactly, at the file's place", () => {
    const t = start();
    const id = railing(t, straight(t));
    const text = t.text();
    const plan = importIfc(text, opts);
    const { part, type } = onlyPart(plan);
    expect(kinds(type)).toEqual(["extrusion", "extrusion", "oriented_extrusion", "extrusion", "extrusion", "extrusion"]);
    expect(resolvedKinds(type)).toEqual(["extrusion", "extrusion", "lying_extrusion", "extrusion", "extrusion", "extrusion"]);
    expect(type.definition.symbol).toHaveLength(6);
    expect(type.definition.source).toMatchObject({ kind: "ifc", entity: "IfcRailing" });
    expect(worldCorners(part, type)).toEqual(fileCorners(text));
    // Its box is the railing's: 2,050 long, 50 deep, 1,100 tall (the rail's top), standing on the floor.
    const b = localBounds(resolveGeometry(type.definition));
    expect(b.max.map((v, i) => Math.round(v - b.min[i]!))).toEqual([2050, 50, 1100]);
    expect(part.offsetMm).toBeCloseTo(0, 9);
    // It is the railing the file names, so the linked original hides once it comes in.
    const guid = new RegExp(`#${id}=IFCRAILING\\('([^']+)'`).exec(text)![1];
    expect(part.provenance).toMatchObject({ ifcGlobalId: guid });
    expect(plan.report.stayLinked).toBe(0);
  });

  it("a post pushed a hair off plumb keeps its outline's way round: read and stored in the same frame", () => {
    // Off plumb by 1.2 millionths: past the reader's plumb test (its plan length over 1e-6), inside the rule's (its
    // cosine over 1 - 1e-12), so it is stored upright. Its 50 x 20 outline runs 50 along x and 20 along y.
    const t = start();
    const leaning = t.extrude(t.rect(50, 20), 1000, t.axis3([1000, 0, 0], [0.0000012, 0, 1], [1, 0, 0]));
    railing(t, [post(t, [0, 0, 0], 50, 1000), leaning]);
    const { part, type } = onlyPart(importIfc(t.text(), opts));
    expect(part.rotationDeg).toBe(0);
    const spans = type.definition.geometry.map((g) => {
      if (g.kind !== "extrusion") throw new Error(`expected upright pieces, got ${g.kind}`);
      const xs = g.profile.map((q) => Number(q[0])), ys = g.profile.map((q) => Number(q[1]));
      return [Math.round(Math.max(...xs) - Math.min(...xs)), Math.round(Math.max(...ys) - Math.min(...ys))];
    });
    expect(spans).toEqual([[50, 50], [50, 20]]);
  });

  it("a sloped handrail of 64 sides comes in, its plan symbol within the 64 points a part keeps", () => {
    const t = start();
    const ring = Array.from({ length: 64 }, (_, k) => [20 * Math.cos((k * Math.PI) / 32), 20 * Math.sin((k * Math.PI) / 32)] as const);
    const [rise, run] = [Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)];
    const handrail = t.extrude(t.polygon(ring), 900, t.axis3([0, 0, 900], [run, 0, rise], [0, 1, 0]));
    railing(t, [post(t, [0, 0, 0], 50, 900), handrail]);
    const plan = importIfc(t.text(), opts);
    const { part, type } = onlyPart(plan);
    expect(kinds(type)).toEqual(["extrusion", "oriented_extrusion"]);
    for (const s of type.definition.symbol) if (s.kind === "polyline") expect(s.points.length).toBeLessThanOrEqual(64);
    // It lands: the part type is one a model holds.
    const landed = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    expect(landed.elements[part.id]).toBeDefined();
    // Every corner where the file puts it.
    expect([...new Set(worldCorners(part, type))].sort()).toEqual([...new Set(fileCorners(t.text()))].sort());
  });

  it("a stair railing whose rail slopes keeps the rail on its slope", () => {
    const t = start();
    const [rise, run] = [Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)];
    railing(t, [
      post(t, [0, 0, 0], 50, 1000),
      post(t, [2000, 0, 2000 * Math.tan(Math.PI / 6)], 50, 1000),
      // The rail climbs 30° from the first post's top to the second's.
      bar(t, [0, 0, 1000], [run, 0, rise], 2000 / run, 50, 40),
    ]);
    const text = t.text();
    const { part, type } = onlyPart(importIfc(text, opts));
    const rail = type.definition.geometry.find((g) => g.kind === "oriented_extrusion");
    expect(rail?.kind === "oriented_extrusion" && rail.axis.map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.866025, 0, 0.5]);
    expect(worldCorners(part, type)).toEqual(fileCorners(text));
  });

  it("a railing that turns a corner, placed at a turn, keeps both runs", () => {
    const t = start();
    railing(t, [
      post(t, [0, 0, 0], 50, 1100),
      post(t, [1500, 0, 0], 50, 1100),
      post(t, [1500, 1200, 0], 50, 1100),
      bar(t, [-25, 0, 1060], [1, 0, 0], 1550, 40, 40),
      bar(t, [1500, -25, 1060], [0, 1, 0], 1250, 40, 40),
    ], [3000, 4000, 0], [Math.cos(Math.PI / 5), Math.sin(Math.PI / 5), 0]);
    const text = t.text();
    const { part, type } = onlyPart(importIfc(text, opts));
    expect(part.rotationDeg).toBeCloseTo(36, 9);
    expect(kinds(type).filter((k) => k === "oriented_extrusion")).toHaveLength(2);
    expect(worldCorners(part, type)).toEqual(fileCorners(text));
  });

  it("one piece it can't draw leaves the whole railing linked, saying which", () => {
    const t = start();
    // The top rail is a round tube swept along a path.
    const path = t.add("IFCPOLYLINE", `(#${t.pt(0, 0, 1100)},#${t.pt(2000, 0, 1100)})`);
    const tube = t.add("IFCSWEPTDISKSOLID", `#${path},20.,$,$,$`);
    railing(t, [post(t, [0, 0, 0], 50, 1100), post(t, [2000, 0, 0], 50, 1100), tube]);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(ofKind(plan.records, "part_type")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([{ reason: "one of its 3 pieces is a round tube swept along a path", count: 1 }]);
  });

  it("one piece pushed at a slant to its own outline stays linked too", () => {
    const t = start();
    // A post whose section is pushed up and sideways: an oblique prism, not a right one.
    const skew = t.extrude(t.rect(50, 50), 1100, t.axis3([1000, 0, 0]), [0.2, 0, 0.98]);
    railing(t, [post(t, [0, 0, 0], 50, 1100), skew]);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([{ reason: "one of its 2 pieces is a prism pushed at a slant to its own outline", count: 1 }]);
  });

  it("copies of one file type placed alike share one part type", () => {
    const t = start();
    const a = railing(t, straight(t), [0, 0, 0]);
    const b = railing(t, straight(t), [5000, 3000, 0], [0, 1, 0]);
    t.type("IFCRAILINGTYPE", "Steel", [a, b]);
    const plan = importIfc(t.text(), opts);
    expect(ofKind(plan.records, "part")).toHaveLength(2);
    expect(ofKind(plan.records, "part_type")).toHaveLength(1);
  });

  it("is written back as an IfcRailing of the same pieces, and comes in again the same", () => {
    const t = start();
    const [rise, run] = [Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)];
    railing(t, [...straight(t), bar(t, [0, 0, 300], [run, 0, rise], 900, 30, 30)], [1000, 2000, 0], undefined, ".HANDRAIL.");
    const { plan, out, again } = roundTrip(t.text());
    const first = onlyPart(plan);
    expect(out.text).toMatch(/IFCRAILING\([^;]*\.HANDRAIL\.\);/);
    // One extrusion per piece, not the box around them.
    const product = readIfcSource(out.text, opts).products.find((p) => p.entity === "IfcRailing");
    expect(product?.geometry.pieces?.map((p) => p.boxEvidence)).toEqual(Array(7).fill("extrusion"));
    const second = onlyPart(again);
    expect(again.report.stayLinked).toBe(0);
    expect(second.type.definition.geometry).toEqual(first.type.definition.geometry);
    expect(second.part.position.x).toBeCloseTo(first.part.position.x, 6);
    expect(second.part.position.y).toBeCloseTo(first.part.position.y, 6);
    expect(second.part.rotationDeg).toBeCloseTo(first.part.rotationDeg, 9);
    expect(worldCorners(second.part, second.type)).toEqual(worldCorners(first.part, first.type));
  });

  /** The railing above, landed, with its type's source and solids swapped as `change` says, then exported. */
  function exportedAs(change: (def: PartTypeElement["definition"]) => PartTypeElement["definition"]) {
    const t = start();
    const [rise, run] = [Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)];
    railing(t, [...straight(t), bar(t, [0, 0, 300], [run, 0, rise], 900, 30, 30)], [1000, 2000, 0], [Math.cos(0.4), Math.sin(0.4), 0], ".HANDRAIL.");
    const plan = importIfc(t.text(), opts);
    const { part, type } = onlyPart(plan);
    const landed = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const changed = { ...type, definition: change(type.definition) } as PartTypeElement;
    const model = { ...landed, elements: { ...landed.elements, [type.id]: changed } } as typeof landed;
    const out = exportIfc({ model, project, timeStamp });
    expect(danglingReferences(readStep(out.text))).toEqual([]);
    return { part, type: changed, out };
  }

  it("a railing type made by a script (parts.pieceAlong) is written piece for piece too, not as its box", () => {
    const { part, type, out } = exportedAs((def) => ({ ...def, source: { kind: "script", key: "railing-pieces" } }));
    expect(out.text).not.toMatch(/IFCBOUNDINGBOX|IFCBLOCK/);
    // A script's type names no IFC class, so it is written as a proxy: its body still one extrusion per piece, each
    // where the part draws it.
    const [product, ...others] = readIfcSource(out.text, opts).products;
    expect(others).toEqual([]);
    expect(product?.entity).toBe("IfcBuildingElementProxy");
    const written = product!.geometry.extrusions;
    expect(written).toHaveLength(7);
    const corners = written.flatMap((x) => [...x.base, ...x.base.map((b) => ({ x: b.x + x.along.x, y: b.y + x.along.y, z: b.z + x.along.z }))]).map((q) => [q.x, q.y, q.z].map((n) => (Math.round(n * 1000) / 1000 + 0).toFixed(3)).join(","));
    // The written outline closes on its first corner; compare the corners themselves.
    expect([...new Set(corners)].sort()).toEqual([...new Set(worldCorners(part, type))].sort());
  });

  it("keeps the 1950 mm gap between two upright script posts without a sloped piece", () => {
    // The first two solids in straight() are the ordinary extrusions that pieceAlong gives upright posts.
    const { part, out } = exportedAs((def) => ({
      ...def, source: { kind: "script" }, geometry: def.geometry.slice(0, 2), symbol: def.symbol.slice(0, 2),
    }));
    const [product] = readIfcSource(out.text, opts).products;
    expect(product?.entity).toBe("IfcBuildingElementProxy");
    const a = part.rotationDeg * Math.PI / 180;
    const spans = product!.geometry.extrusions.map(({ base }) => {
      const xs = base.map((q) => (q.x - part.position.x) * Math.cos(a) + (q.y - part.position.y) * Math.sin(a));
      return [Math.round(Math.min(...xs)), Math.round(Math.max(...xs))];
    });
    expect(spans).toHaveLength(2);
    expect(spans).toEqual(expect.arrayContaining([[-1025, -975], [975, 1025]]));
  });

  it("a type of one sloped piece is written as that piece on its slope, not as its box", () => {
    const { out } = exportedAs((def) => ({ ...def, source: { kind: "script" }, geometry: def.geometry.filter((g) => g.kind === "oriented_extrusion" && g.axis[2] !== 0) }));
    expect(out.text).not.toMatch(/IFCBOUNDINGBOX|IFCBLOCK/);
    const [product] = readIfcSource(out.text, opts).products;
    const [only, ...more] = product?.geometry.extrusions ?? [];
    expect(more).toEqual([]);
    const a = only!.along;
    // 900 long, rising at 30 degrees.
    expect(Math.hypot(a.x, a.y, a.z)).toBeCloseTo(900, 3);
    expect(a.z).toBeCloseTo(450, 3);
  });
});
