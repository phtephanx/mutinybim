/**
 * @jest-environment node
 *
 * A part's extrusion stood on its side (`mount: "on_side"`) lies along the part's x, its outline the cross-section.
 * Every reader keeps that prism, never more than its box: sections and elevations (a notched section a closed mesh of
 * itself, a convex one a piece), picking (which reads the same solid), mesh export, and the box-based readers (plan,
 * footprint, travel, bounds), which stay as they were because a lying prism's box is exactly its plan rectangle.
 * Fails on the old code, which turned an on-side extrusion into its bounding box everywhere.
 */
import {
  DEFAULT_SETTINGS,
  asElementId,
  asRevision,
  buildViewPickIndex,
  localBounds,
  lyingConvexPieces,
  lyingMesh,
  mountedGeometry,
  partFootprint,
  partPlanOutline,
  pickAt,
  planCommit,
  resolveGeometry,
  type ModelState,
  type PartInstance,
  type PartTypeElement,
  type ResolvedPrimitive,
  type ViewElement,
} from "../src";
import { elementSolid } from "../src/drawing/solids";
import { extractExportScene } from "../src/formats";
import { travelObstacles } from "../src/part-model/travel-obstacles";

type Q = [number, number];
/** A right-angled wedge 1000 mm a side, 100 mm thick: on its side it fills y + z <= 1000 for x in [-100, 0]. */
const WEDGE: Q[] = [[0, 0], [1000, 0], [0, 1000]];
/** An L 1000 mm a side with 200 mm legs. */
const ELL: Q[] = [[0, 0], [1000, 0], [1000, 200], [200, 200], [200, 1000], [0, 1000]];
const AT = { x: 10000, y: 20000 };

function typeOf(profile: Q[]): PartTypeElement {
  return {
    id: asElementId("t"), kind: "part_type", version: 0, authoredRev: {},
    definition: {
      familyName: "Bracket", typeName: "Bracket", category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
      geometry: [{ kind: "extrusion", profile, z: 0, height: 100 }],
      symbol: [],
      tagFields: ["mark"],
      source: { kind: "ifc", entity: "IfcBuildingElementProxy", typeName: "Bracket", boundingBoxGeometry: true },
    },
  };
}

function model(profile: Q[], mount: PartInstance["mount"] = "on_side"): { model: ModelState; part: PartInstance; type: PartTypeElement } {
  const type = typeOf(profile);
  const part: PartInstance = {
    id: asElementId("p"), kind: "part", version: 0, authoredRev: {}, typeId: type.id, levelId: asElementId("L1"),
    position: AT, offsetMm: 0, rotationDeg: 0, mark: "B-1", values: {}, ...(mount ? { mount } : {}),
  };
  const level = { id: asElementId("L1"), kind: "level" as const, version: 0, authoredRev: {}, name: "Level 1", elevationMm: 0 };
  return { model: { modelId: "m", revision: asRevision(1), elements: { L1: level, t: type, p: part }, connections: [], settings: DEFAULT_SETTINGS }, part, type };
}

/** The box the old code drew for an on-side extrusion: its upright bounds turned (x, y, z) -> (-z, y, x). */
function oldBox(profile: Q[], z = 0, h = 100): { min: number[]; max: number[] } {
  const xs = profile.map((q) => q[0]), ys = profile.map((q) => q[1]);
  return { min: [-(z + h), Math.min(...ys), Math.min(...xs)], max: [-z + 0, Math.max(...ys), Math.max(...xs)] };
}

/** A closed triangle mesh's enclosed volume (positive when its faces are turned out) and whether every edge is met once each way. */
function closedVolume(positions: ArrayLike<number>, indices: ArrayLike<number>): { volume: number; closed: boolean } {
  const edges = new Set<string>();
  let volume = 0;
  const key = (i: number) => `${positions[3 * i]},${positions[3 * i + 1]},${positions[3 * i + 2]}`;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const ids = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    ids.forEach((a, k) => edges.add(`${key(a)}>${key(ids[(k + 1) % 3]!)}`));
    const [a, b, c] = ids.map((i) => [positions[3 * i]!, positions[3 * i + 1]!, positions[3 * i + 2]!]) as [number[], number[], number[]];
    volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
  }
  let closed = true;
  for (const e of edges) if (!edges.has(e.split(">").reverse().join(">"))) closed = false;
  return { volume, closed };
}

const lying = (profile: Q[]) => mountedGeometry(resolveGeometry(typeOf(profile).definition), "on_side")[0] as Extract<ResolvedPrimitive, { kind: "lying_extrusion" }>;

describe("an extrusion stood on its side", () => {
  it("is a prism lying along x, its outline the cross-section, inside the old box and filling it end to end", () => {
    const p = lying(WEDGE);
    expect(p.kind).toBe("lying_extrusion");
    expect(p.section).toEqual(WEDGE.map(([x, y]) => ({ y, z: x })));
    expect([p.x, p.length]).toEqual([-100, 100]);
    const b = localBounds([p]);
    expect([[...b.min], [...b.max]]).toEqual([oldBox(WEDGE).min, oldBox(WEDGE).max]);
  });

  it("turned over or as drawn, an extrusion stays an upright extrusion", () => {
    const def = typeOf(WEDGE).definition;
    expect(mountedGeometry(resolveGeometry(def), "turned_over")[0]?.kind).toBe("extrusion");
    expect(mountedGeometry(resolveGeometry(def), undefined)[0]?.kind).toBe("extrusion");
  });

  it("its mesh is closed, faces turned out, and holds exactly the section's area times its length", () => {
    for (const [profile, area] of [[WEDGE, 500_000], [ELL, 1000 * 200 + 200 * 800]] as const) {
      const mesh = lyingMesh(lying([...profile]));
      expect(mesh.exact).toBe(true);
      const { volume, closed } = closedVolume(mesh.positions, mesh.indices);
      expect(closed).toBe(true);
      expect(volume).toBeCloseTo(area * 100, 3);
    }
  });

  it("its convex pieces lie inside the old box and cover the section's area exactly", () => {
    const ell = lying(ELL);
    const pieces = lyingConvexPieces(ell);
    expect(pieces.length).toBeGreaterThan(1);
    const box = oldBox(ELL);
    let area = 0;
    for (const [r0, r1] of pieces) {
      for (const q of [...r0, ...r1]) for (let k = 0; k < 3; k++) {
        expect(q[k]!).toBeGreaterThanOrEqual(box.min[k]! - 1e-9);
        expect(q[k]!).toBeLessThanOrEqual(box.max[k]! + 1e-9);
      }
      expect(r0.every((q) => q[0] === -100) && r1.every((q) => q[0] === 0)).toBe(true);
      for (let i = 0; i < r0.length; i++) {
        const a = r0[i]!, b = r0[(i + 1) % r0.length]!;
        area += (a[1]! * b[2]! - b[1]! * a[2]!) / 2;
      }
    }
    expect(Math.abs(area)).toBeCloseTo(1000 * 200 + 200 * 800, 6);
  });

  it("a section that can't be cut or meshed falls back to its box, so the part never loses its body", () => {
    const flat = { kind: "lying_extrusion" as const, section: [{ y: 0, z: 0 }, { y: 500, z: 0 }, { y: 1000, z: 0 }], x: -100, length: 100 };
    const pieces = lyingConvexPieces(flat);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]![0]).toHaveLength(4);
    const mesh = lyingMesh({ ...flat, section: [{ y: 0, z: 0 }, { y: 1000, z: 0 }, { y: 500, z: 0 }, { y: 0, z: 10 }] });
    expect(mesh.indices.length).toBeGreaterThan(0);
  });

  it("an outline touching itself is its box for every reader: clash and sections agree with the 3D view", () => {
    // Two 100 mm squares meeting at one corner: the mesher can't close it from its own corners, so all read the box.
    const bowtie = { kind: "lying_extrusion" as const, section: [{ y: 0, z: 0 }, { y: 100, z: 0 }, { y: 100, z: 100 }, { y: 200, z: 100 }, { y: 200, z: 200 }, { y: 100, z: 200 }, { y: 100, z: 100 }, { y: 0, z: 100 }], x: -50, length: 50 };
    const mesh = lyingMesh(bowtie);
    expect(mesh.exact).toBe(false);
    const pieces = lyingConvexPieces(bowtie);
    expect(pieces).toHaveLength(1);
    const ends = pieces[0]![0].map((q) => [q[1], q[2]]).sort();
    expect(ends).toEqual([[0, 0], [0, 200], [200, 0], [200, 200]]);
  });

  it("a prism with no length (a type of zero or negative height) has no body, as an upright one has none", () => {
    for (const length of [0, -100]) {
      const p = { kind: "lying_extrusion" as const, section: WEDGE.map(([x, y]) => ({ y, z: x })), x: 0, length };
      expect(lyingConvexPieces(p)).toEqual([]);
      expect(lyingMesh(p).indices.length).toBe(0);
    }
  });
});

describe("readers of a part stood on its side", () => {
  it("section: a convex section is one piece of its own corners, not the box's", () => {
    const { model: m, part } = model(WEDGE);
    const solid = elementSolid(m, part, 0);
    expect(solid?.mesh).toBeUndefined();
    expect(solid?.pieces).toHaveLength(1);
    const corners = solid!.pieces[0]!.r0.map((q) => [q.x, q.y, q.z]);
    expect(corners).toHaveLength(3);
    expect(corners.map((q) => q.join(",")).sort()).toEqual(WEDGE.map(([x, y]) => `${AT.x - 100},${AT.y + y},${x}`).sort());
  });

  it("section: a notched section is a closed mesh of itself, its notch left open", () => {
    const { model: m, part } = model(ELL);
    const mesh = elementSolid(m, part, 0)?.mesh;
    if (!mesh) throw new Error("expected a mesh");
    const { volume, closed } = closedVolume(mesh.positions, mesh.indices);
    expect(closed).toBe(true);
    expect(volume).toBeCloseTo((1000 * 200 + 200 * 800) * 100, 0);
  });

  it("section: turned in plan, it turns with the part", () => {
    const { model: m, part } = model(WEDGE);
    const solid = elementSolid(m, { ...part, rotationDeg: 90 }, 0);
    const corners = solid!.pieces[0]!.r0.map((q) => `${Math.round(q.x)},${Math.round(q.y)},${Math.round(q.z)}`).sort();
    // Turned 90 degrees, local (x, y) -> (-y, x).
    expect(corners).toEqual(WEDGE.map(([x, y]) => `${AT.x - y},${AT.y - 100},${x}`).sort());
  });

  it("picking in an elevation reads the wedge, not its box: its empty half is no longer picked", () => {
    const { model: base } = model(WEDGE);
    const d = planCommit(base, [], { idempotencyKey: "lying-view", baseRevision: base.revision, actor: { id: "a", name: "A", kind: "human" }, command: { type: "create_view", viewId: "v", name: "Looking west", viewType: "section", props: { scale: 48, section: { start: { x: AT.x + 500, y: AT.y - 1000 }, end: { x: AT.x + 500, y: AT.y + 2000 }, direction: 1, depthMm: 5000 } } } }, () => "2026-12-17T00:00:00.000Z");
    if (!d.ok) throw new Error(d.error.message);
    const view = d.model.elements["v"] as ViewElement;
    const index = buildViewPickIndex(d.model, view);
    // Drawing frame: u along the cut from its start (world y + 1000 here), v the height.
    expect(pickAt(index, { x: 1100, y: 100 }, 1)).toEqual(["p"]);
    expect(pickAt(index, { x: 1900, y: 900 }, 1)).toEqual([]);
  });

  it("mesh export holds the wedge's volume, half its old box's", () => {
    const { model: m } = model(WEDGE);
    const node = extractExportScene(m, { kind: "model" }).nodes.find((n) => n.id === "p");
    if (!node) throw new Error("no node for the part");
    const { volume, closed } = closedVolume(node.positions, node.indices);
    expect(closed).toBe(true);
    expect(volume).toBeCloseTo(500_000 * 100, -2);
  });

  it("plan, footprint, label bounds and travel stay as they were: a lying prism's plan is its box's rectangle", () => {
    const { model: m, part, type } = model(WEDGE);
    const box = oldBox(WEDGE);
    expect(partFootprint(type, part).map((q) => [q.x, q.y])).toEqual([[box.min[0], box.min[1]], [box.max[0], box.min[1]], [box.max[0], box.max[1]], [box.min[0], box.max[1]]].map(([x, y]) => [x! + AT.x, y! + AT.y]));
    const plan = partPlanOutline(m, part);
    expect(plan.bounds).toEqual({ min: { x: AT.x + box.min[0]!, y: AT.y + box.min[1]! }, max: { x: AT.x + box.max[0]!, y: AT.y + box.max[1]! } });
    // Travel: a mounted part is never an exact contact witness; it is still in the way.
    const mover: PartInstance = { ...part, id: asElementId("mover"), position: { x: AT.x - 3000, y: AT.y }, mount: undefined };
    const reach = { min: [AT.x - 5000, AT.y - 5000, -5000] as const, max: [AT.x + 5000, AT.y + 5000, 5000] as const };
    expect(travelObstacles(m, mover, { min: [...reach.min], max: [...reach.max] })).toEqual([{ id: "p" }]);
  });
});
