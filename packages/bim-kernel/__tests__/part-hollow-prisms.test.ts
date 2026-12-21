/** @jest-environment node */
import { drawPartSymbol } from "../src/drawing/runs";
import { elementSolid } from "../src/drawing/solids";
import {
  DEFAULT_SETTINGS, asElementId, asRevision, exampleFloorDrain, exampleFoldingLeaves,
  partClashPrisms, partHollowPrisms, partThroughRings,
  type ModelState, type PartInstance, type PartTypeDefinition, type PartTypeElement, type Sketch,
} from "../src";

function bore(end: number, offset = 0, operation: "cut" | "join" | "intersect" = "cut"): PartTypeDefinition {
  const circle = (id: string, radius: number, u: number): Sketch => ({
    id, name: id, plane: "base",
    points: [{ id: "center", u, v: 0 }],
    entities: [{ id: "circle", kind: "circle", center: "center", radius }],
    constraints: [{ kind: "fix", point: "center", u, v: 0 }],
  });
  return {
    ...exampleFloorDrain(),
    model: {
      id: "test_hollow", planDisplay: "model", referencePlanes: [], types: [],
      sketches: [circle("outside", 50, 0), circle("inside", 40, offset)],
      features: [
        { id: "stock", name: "Stock", kind: "extrude", sketch: "outside", operation: "join", start: -100, end: 100 },
        { id: "cut", name: "Cut", kind: "extrude", sketch: "inside", operation, start: -101, end },
      ],
    },
  };
}

it("preserves a small circular through-cut even without a mesh provider", () => {
  const def = bore(101);
  const prisms = partHollowPrisms(def);
  expect(partClashPrisms(def)).toBe(prisms);
  expect(prisms?.length).toBeGreaterThan(4);
  expect(partHollowPrisms(def)).toBe(prisms);
  for (const [bottom, top] of prisms!) {
    expect(bottom.every(([,,z]) => z === -100)).toBe(true);
    expect(top.every(([,,z]) => z === 100)).toBe(true);
    // No convex cell spans the bore, including its centre.
    const x = bottom.reduce((s, p) => s + p[0], 0) / bottom.length;
    const y = bottom.reduce((s, p) => s + p[1], 0) / bottom.length;
    expect(Math.hypot(x, y)).toBeGreaterThan(39);
  }
});

it("defers a blind pocket, an edge cut and a non-extrusion to general geometry", () => {
  expect(partClashPrisms(bore(101, 0, "intersect"))).toBeNull();
  expect(partHollowPrisms(bore(99))).toBeNull();
  expect(partHollowPrisms(bore(101, 15))).toBeNull();
  expect(partHollowPrisms(exampleFloorDrain())).toBeNull();
});

it("keeps both circular steps without classifying a solid as a sleeve", () => {
  const def = bore(180, 0, "join");
  const pieces = partClashPrisms(def);
  expect(pieces).toHaveLength(2);
  expect(partClashPrisms(def)).toBe(pieces);
  expect(partThroughRings(pieces!)).toEqual([]);
  expect(partHollowPrisms(def)).toBeNull();
  for (const [i, [bottom, top]] of pieces!.entries()) {
    const radius = i === 0 ? 50 : 40;
    expect(top.every(([,,z]) => z === (i === 0 ? 100 : 180))).toBe(true);
    for (const [x, y] of bottom) expect(Math.hypot(x, y)).toBeCloseTo(radius);
  }
});

it("keeps posed bodies separate and never grants a tunnel through an assembly", () => {
  const door = exampleFoldingLeaves();
  const flat = partClashPrisms(door, { fold_q: 0 });
  const folded = partClashPrisms(door, { fold_q: 1 });
  expect(flat).toHaveLength(3);
  expect(folded).toHaveLength(3);
  expect(folded).toBe(partClashPrisms(door, { fold_q: 1 }));
  const extentY = (pieces: NonNullable<typeof flat>) => Math.max(...pieces.flat(2).map(p => p[1]));
  expect(extentY(flat!)).toBeCloseTo(40);
  expect(extentY(folded!)).toBeCloseTo(1200);
  expect(partHollowPrisms(door)).toBeNull();
  expect(partClashPrisms(bore(99))).toBeNull();
  expect(partClashPrisms(exampleFloorDrain())).toBeNull();
});

function offsetLoft(radius = 10, end = 6000): PartTypeDefinition {
  const sketch = (id: string, plane: string, u: number, r: number): Sketch => ({
    id, name: id, plane,
    points: [{ id: "center", u, v: u / 10 }],
    entities: [{ id: "circle", kind: "circle", center: "center", radius: r }],
    constraints: [{ kind: "fix", point: "center", u, v: u / 10 }],
  });
  return {
    ...exampleFloorDrain(),
    model: {
      schema: 2, id: "offset", planDisplay: "model", symbols: [], types: [],
      referencePlanes: [{ id: "end", name: "End", axis: "x", offset: end }],
      sketches: [sketch("a", "center_lr", 0, 10), sketch("b", "end", 6000, radius)],
      profiles: ["a", "b"].map(id => ({ id, name: id, sketch: id, outer: { edges: ["circle"] } })),
      features: [{ kind: "loft", id: "bar", name: "Bar", operation: "join", profiles: ["a", "b"] }],
    },
  };
}

it("keeps both offset ends of a straight constant-section loft without a mesh provider", () => {
  const def = offsetLoft();
  const pieces = partClashPrisms(def);
  expect(pieces).toHaveLength(1);
  expect(partClashPrisms(def)).toBe(pieces);
  expect(partThroughRings(pieces!)).toEqual([]);
  const [a, b] = pieces![0]!;
  a.forEach(([x, y, z], i) => {
    expect(x).toBe(0);
    expect(Math.hypot(y, z)).toBeCloseTo(10);
    expect(b[i]![0]).toBe(6000);
    expect(b[i]![1] - y).toBeCloseTo(6000);
    expect(b[i]![2] - z).toBeCloseTo(600);
  });
});

it("defers tapered and coplanar lofts to general geometry", () => {
  expect(partClashPrisms(offsetLoft(8))).toBeNull();
  expect(partClashPrisms(offsetLoft(10.0004))).toBeNull(); // Sub-grid radius change, not rounded sketch coordinates.
  expect(partClashPrisms(offsetLoft(10, 0))).toBeNull();
});

it("projects the translated profile without a provider in a plan and a section", () => {
  const type: PartTypeElement = {
    id: asElementId("type"), kind: "part_type", version: 0, authoredRev: {}, definition: offsetLoft(),
  };
  const part: PartInstance = {
    id: asElementId("part"), kind: "part", typeId: type.id, levelId: asElementId("level"), version: 0,
    authoredRev: {}, position: { x: 1000, y: 2000 }, rotationDeg: 0, offsetMm: 300, mark: "B", values: {},
  };
  const level = { id: part.levelId, kind: "level" as const, version: 0, authoredRev: {}, name: "Level", elevationMm: 4000 };
  const model: ModelState = {
    modelId: "offset", revision: asRevision(1), elements: { type, part, level }, connections: [], settings: DEFAULT_SETTINGS,
  };
  const solid = elementSolid(model, part, 0);
  expect(solid?.mesh).toBeDefined();
  const mesh = solid!.mesh!;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const x = mesh.positions[i]! - 1000;
    expect(Math.abs(mesh.positions[i + 1]! - 2000 - x)).toBeLessThanOrEqual(10.001);
    expect(Math.abs(mesh.positions[i + 2]! - 4300 - x / 10)).toBeLessThanOrEqual(10.001);
  }
  const lines: number[] = [];
  drawPartSymbol(model, part, (a, b) => lines.push(Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y))), () => {}, false);
  expect(Math.max(...lines)).toBeGreaterThan(5900);
  const definition = type.definition;
  for (const unsupported of [
    offsetLoft(8), offsetLoft(10, 0),
    { ...definition, model: { ...definition.model!, profiles: [] } },
  ]) {
    const other = { ...model, elements: { ...model.elements, type: { ...type, definition: unsupported } } };
    expect(elementSolid(other, part, 0)?.mesh).toBeUndefined();
  }
});
