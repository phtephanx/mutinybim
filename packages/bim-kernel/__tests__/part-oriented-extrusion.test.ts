/**
 * @jest-environment node
 *
 * A part type's `oriented_extrusion` is an outline pushed along its own direction (a level or sloped rail, a raked
 * baluster): the solid an imported railing of several pieces keeps for each piece that doesn't stand upright. Every
 * reader draws that prism where it is: its corners, bounds, mesh, convex pieces (clash), sections and mesh export, and
 * a part turned over or stood on its side turns it with the part. Pushed straight up it is the upright extrusion, and
 * an existing extrusion reads exactly as before.
 *
 * Fails before `oriented_extrusion`: the schema refuses the kind.
 */
import {
  DEFAULT_SETTINGS,
  asElementId,
  asRevision,
  localBounds,
  lyingConvexPieces,
  lyingCorners,
  lyingMesh,
  mountPoint,
  mountedGeometry,
  orientedExtrusionFrame,
  partTypeDefinitionSchema,
  primitivePlanSymbol,
  resolveGeometry,
  type ModelState,
  type PartInstance,
  type PartPrimitive,
  type PartTypeDefinition,
  type ResolvedPrimitive,
} from "../src";
import { elementSolid } from "../src/drawing/solids";
import { extractExportScene } from "../src/formats";

type V3 = [number, number, number];
const COS = Math.cos(Math.PI / 6), SIN = Math.sin(Math.PI / 6);
/** A 50 × 40 rail climbing 30° east from (0, 0, 1000) for 2,000 mm: its section's middle on that line. */
const SLOPED: PartPrimitive = { kind: "oriented_extrusion", profile: [[-25, 980], [25, 980], [25, 1020], [-25, 1020]], z: 0, height: 2000, axis: [COS, 0, SIN] };

function definition(geometry: PartPrimitive[]): PartTypeDefinition {
  return {
    familyName: "Rail", typeName: "Rail", category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry, symbol: [], tagFields: ["mark"], source: { kind: "ifc", entity: "IfcRailing", typeName: "Rail", boundingBoxGeometry: true },
  };
}

const lying = (p: PartPrimitive, mount?: PartInstance["mount"]) => mountedGeometry(resolveGeometry(definition([p])), mount)[0] as Extract<ResolvedPrimitive, { kind: "lying_extrusion" }>;
const key = (q: readonly number[]) => q.map((n) => (Math.round(n * 1e6) / 1e6 + 0).toFixed(6)).join(",");

/** The rail's corners as a reader should find them: its frame worked out by hand. */
function slopedCorners(): string[] {
  // Across is level and square to the push: +y turned to (0, 1, 0) here; up is push × across.
  const along: V3 = [COS, 0, SIN], across: V3 = [0, 1, 0], up: V3 = [-SIN, 0, COS];
  const out: string[] = [];
  for (const t of [0, 2000]) for (const [a, b] of [[-25, 980], [25, 980], [25, 1020], [-25, 1020]] as const) {
    out.push(key([0, 1, 2].map((i) => along[i]! * t + across[i]! * a + up[i]! * b)));
  }
  return out.sort();
}

function closedVolume(positions: ArrayLike<number>, indices: ArrayLike<number>): { volume: number; closed: boolean } {
  const edges = new Set<string>();
  let volume = 0;
  const k = (i: number) => `${positions[3 * i]},${positions[3 * i + 1]},${positions[3 * i + 2]}`;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ids = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    ids.forEach((a, j) => edges.add(`${k(a)}>${k(ids[(j + 1) % 3]!)}`));
    const [a, b, c] = ids.map((i) => [positions[3 * i]!, positions[3 * i + 1]!, positions[3 * i + 2]!]) as [number[], number[], number[]];
    volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
  }
  let closed = true;
  for (const e of edges) if (!edges.has(e.split(">").reverse().join(">"))) closed = false;
  return { volume, closed };
}

function model(geometry: PartPrimitive[], at = { x: 10000, y: 20000 }, rotationDeg = 0): { model: ModelState; part: PartInstance } {
  const type = { id: asElementId("t"), kind: "part_type" as const, version: 0, authoredRev: {}, definition: definition(geometry) };
  const part: PartInstance = { id: asElementId("p"), kind: "part", version: 0, authoredRev: {}, typeId: type.id, levelId: asElementId("L1"), position: at, offsetMm: 0, rotationDeg, mark: "R-1", values: {} };
  const level = { id: asElementId("L1"), kind: "level" as const, version: 0, authoredRev: {}, name: "Level 1", elevationMm: 0 };
  return { model: { modelId: "m", revision: asRevision(1), elements: { L1: level, t: type, p: part }, connections: [], settings: DEFAULT_SETTINGS }, part };
}

describe("an outline pushed along its own direction", () => {
  it("is stored as itself, and a direction of no length is refused", () => {
    expect(partTypeDefinitionSchema.safeParse(definition([SLOPED])).success).toBe(true);
    expect(partTypeDefinitionSchema.safeParse(definition([{ ...SLOPED, axis: [0, 0, 0] }])).success).toBe(false);
  });

  it("pushed straight up it is the upright extrusion, the same numbers", () => {
    const up = resolveGeometry(definition([{ ...SLOPED, axis: [0, 0, 5] }]))[0];
    const plain = resolveGeometry(definition([{ kind: "extrusion", profile: (SLOPED as { profile: [number, number][] }).profile, z: 0, height: 2000 }]))[0];
    expect(up).toEqual(plain);
    expect(orientedExtrusionFrame([0, 0, 1])).toBeNull();
  });

  it("sloped, its corners are where its frame puts them, and its box is theirs", () => {
    const p = lying(SLOPED);
    expect(p.kind).toBe("lying_extrusion");
    expect(lyingCorners(p).map(key).sort()).toEqual(slopedCorners());
    const b = localBounds([p]);
    expect(key(b.min)).toBe(key([-SIN * 1020, -25, 980 * COS]));
    expect(key(b.max)).toBe(key([2000 * COS - SIN * 980, 25, 2000 * SIN + 1020 * COS]));
  });

  it("its mesh is closed, turned out, and holds its section's area times its length; its convex piece is its own corners", () => {
    const p = lying(SLOPED);
    const mesh = lyingMesh(p);
    expect(mesh.exact).toBe(true);
    const { volume, closed } = closedVolume(mesh.positions, mesh.indices);
    expect(closed).toBe(true);
    expect(volume).toBeCloseTo(50 * 40 * 2000, 3);
    const pieces = lyingConvexPieces(p);
    expect(pieces).toHaveLength(1);
    expect([...pieces[0]![0], ...pieces[0]![1]].map(key).sort()).toEqual(slopedCorners());
  });

  it("level along y (a rail running north), its corners are on that line", () => {
    const p = lying({ kind: "oriented_extrusion", profile: [[-10, 0], [10, 0], [10, 30], [-10, 30]], z: 100, height: 500, axis: [0, 1, 0] });
    // Across a push north is west (-x); up is up.
    const want = [100, 600].flatMap((t) => [[-10, 0], [10, 0], [10, 30], [-10, 30]].map(([a, b]) => key([-a!, t, b!]))).sort();
    expect(lyingCorners(p).map(key).sort()).toEqual(want);
  });

  it("a part stood on its side or turned over turns it with the part", () => {
    for (const mount of ["on_side", "turned_over"] as const) {
      const p = lying(SLOPED, mount);
      expect(lyingCorners(p).map(key).sort()).toEqual(lyingCorners(lying(SLOPED)).map((q) => key(mountPoint(mount, q))).sort());
    }
  });

  it("a section reads it as its own convex piece, turned and moved with the part", () => {
    const { model: m, part } = model([SLOPED], { x: 10000, y: 20000 }, 90);
    const solid = elementSolid(m, part, 0);
    const corners = solid!.pieces.flatMap((piece) => [...piece.r0, ...piece.r1]).map((q) => key([q.x, q.y, q.z])).sort();
    // Turned 90°: local (x, y) -> (-y, x), then moved to the part's point.
    const want = slopedCorners().map((s) => s.split(",").map(Number)).map(([x, y, z]) => key([10000 - y!, 20000 + x!, z!])).sort();
    expect(corners).toEqual(want);
  });

  it("mesh export holds its volume", () => {
    const { model: m } = model([SLOPED]);
    const node = extractExportScene(m, { kind: "model" }).nodes.find((n) => n.id === "p");
    if (!node) throw new Error("no node for the part");
    const { volume, closed } = closedVolume(node.positions, node.indices);
    expect(closed).toBe(true);
    expect(volume).toBeCloseTo(50 * 40 * 2000, -2);
  });

  it("keeps the plan extents when the closest vertices straddle the ends", () => {
    const profile = Array.from({ length: 64 }, (_, k): [number, number] => {
      const offset = (k % 32) - 16;
      const angle = Math.abs(offset) === 1 ? (k - offset) * Math.PI / 32 + offset * 0.08 : k * Math.PI / 32;
      return [100 * Math.cos(angle), 100 * Math.sin(angle)];
    });
    const run = 900 * Math.cos(Math.PI / 6);
    const symbol = primitivePlanSymbol({ kind: "oriented_extrusion", profile, z: 0, height: 900, axis: [run / 900, 0, 0.5] });
    if (symbol.kind !== "polyline") throw new Error("expected a bar outline");
    expect(symbol.points.length).toBeLessThanOrEqual(64);
    const xs = symbol.points.map(([x]) => Number(x));
    const ys = symbol.points.map(([, y]) => Number(y));
    expect(Math.min(...xs)).toBeCloseTo(-50, 5);
    expect(Math.max(...xs)).toBeCloseTo(run + 50, 5);
    expect(Math.min(...ys)).toBeCloseTo(-100, 5);
    expect(Math.max(...ys)).toBeCloseTo(100, 5);
  });

  it("a sloped 64-sided bar keeps a plan symbol a part type can hold: at most 64 points, within a hair of its outline", () => {
    // A 40 mm round handrail of 64 sides, 900 long, rising at 30 degrees: the hull of its two ends has 66 corners.
    const profile = Array.from({ length: 64 }, (_, k) => [20 * Math.cos((k * Math.PI) / 32), 20 * Math.sin((k * Math.PI) / 32)] as [number, number]);
    const bar: PartPrimitive = { kind: "oriented_extrusion", profile, z: 0, height: 900, axis: [Math.cos(Math.PI / 6), 0, 0.5] };
    const symbol = primitivePlanSymbol(bar);
    if (symbol.kind !== "polyline") throw new Error(`expected a polyline, got ${symbol.kind}`);
    expect(symbol.points.length).toBeLessThanOrEqual(64);
    const def: PartTypeDefinition = { ...definition([bar]), symbol: [symbol] };
    expect(partTypeDefinitionSchema.safeParse(def).success).toBe(true);
    // Every point on the bar's plan outline: across it no wider than the bar, along it from one end to the other.
    for (const [x, y] of symbol.points as [number, number][]) {
      expect(Math.abs(y)).toBeLessThanOrEqual(20 + 1e-6);
      expect(x).toBeGreaterThanOrEqual(-20 * 0.5 - 1e-6);
      expect(x).toBeLessThanOrEqual(900 * Math.cos(Math.PI / 6) + 20 * 0.5 + 1e-6);
    }
    // And the outline still spans the whole bar: its far ends and its full width are kept.
    const xs = symbol.points.map((q) => Number(q[0])), ys = symbol.points.map((q) => Number(q[1]));
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(40, 1);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(900 * Math.cos(Math.PI / 6) + 20, 1);
  });
});
