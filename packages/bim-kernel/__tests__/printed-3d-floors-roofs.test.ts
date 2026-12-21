/**
 * @jest-environment node
 *
 * Printed (hidden-line) 3D views draw floor slabs, roofs and ceilings as
 * solids: their edges print, and they hide what is behind them, as the live
 * 3D view and the mesh export show them. A floor with a stair hole or an L
 * outline is one closed body (no triangle seams print, and no line under a
 * seam shows through it), a ramp prints along its slope, and a camera view
 * with no box of its own frames the model's floors rather than a fixed 0-30 ft.
 *
 * Fails on the previous code: `elementSolid` has no body for a slab or a
 * ceiling, so a printed 3D view drew walls standing on nothing and hid
 * nothing behind a floor; and `viewWindow` framed a camera view without a box
 * from 0 to 30 ft, cutting off a taller building's roof.
 */
import { buildViewScene, cameraWindow, DEFAULT_SETTINGS, isKind, modelToPaper, viewCropBox3d, viewWindowIn, type ModelState, type Primitive, type Vec2, type ViewElement } from "../src";
import { elementSolid, viewSolid3d } from "../src/drawing/solids";
import { cellFor, FaceIndex, splitHidden, type Face } from "../src/drawing/projection";
import { cameraFrame, type CropBox3d, type View3dCamera } from "../src/view3d";
import { extractExportScene } from "../src/export/mesh-scene";
import { Log } from "./a13a-fixtures";

type Line = Extract<Primitive, { kind: "line" }>;
type P3 = { x: number; y: number; z: number };

const FT = 304.8;
const WALL_H = 4000;
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const box = (min: P3, max: P3): CropBox3d => ({
  center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
  halfSize: { x: (max.x - min.x) / 2, y: (max.y - min.y) / 2, z: (max.z - min.z) / 2 },
  rotationDeg: 0,
});

function emptyModel(id: string, levels: ReadonlyArray<readonly [string, string, number]>): Log {
  const m = new Log({ modelId: id, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  for (const [levelId, name, elevationMm] of levels) m.ok({ type: "create_level", levelId, name, elevationMm });
  return m;
}

/** A 10 x 8 m two-storey box: walls on Level 1 and Level 2, a Level 2 floor 300 mm past the walls with a stair hole, a flat roof overhanging 600 mm, a Level 1 ceiling, and two Level 1 partitions 3 m tall: one under the floor, one under the stair hole. */
function twoStoreyBox(id = "printed-3d"): Log {
  const m = emptyModel(id, [["L1", "Level 1", 0], ["L2", "Level 2", WALL_H], ["RF", "Roof", 2 * WALL_H]]);
  const corners = rect(0, 0, 10_000, 8000);
  for (const level of ["L1", "L2"]) {
    for (let i = 0; i < 4; i++) {
      const start = corners[i] as Vec2;
      const end = corners[(i + 1) % 4] as Vec2;
      m.ok({ type: "create_element", elementId: `w-${level}-${i}`, kind: "wall", levelId: level, placement: { kind: "line", start, end }, size: { heightMm: WALL_H, thicknessMm: 200 } });
    }
  }
  m.ok({ type: "create_element", elementId: "floor-2", kind: "slab", levelId: "L2", placement: { kind: "area", outline: rect(-300, -300, 10_300, 8300), holes: [rect(6000, 5000, 8000, 7000)] }, size: { thicknessMm: 200 } });
  m.ok({ type: "create_element", elementId: "roof", kind: "architecture.roof", levelId: "RF", placement: { kind: "area", outline: rect(-600, -600, 10_600, 8600) }, values: {} });
  m.ok({ type: "create_ceiling", ceilings: [{ ceilingId: "clg-1", levelId: "L1", outline: rect(100, 100, 9900, 7900), heightMm: 2700 }] });
  m.ok({ type: "create_element", elementId: "under-floor", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 2000, y: 3000 }, end: { x: 5000, y: 3000 } }, size: { heightMm: 3000, thicknessMm: 200 } });
  m.ok({ type: "create_element", elementId: "under-hole", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 6500, y: 6000 }, end: { x: 7500, y: 6000 } }, size: { heightMm: 3000, thicknessMm: 200 } });
  return m;
}

function view(m: ModelState, id: string): ViewElement {
  const v = m.elements[id];
  if (!v || !isKind(v, "view")) throw new Error(`no view ${id}`);
  return v;
}

/** The view's printed lines, and a way to put a model point on its paper (through its camera). */
function printed(m: ModelState, viewId: string): { lines: Line[]; paper: (q: P3) => Vec2 } {
  const camera = view(m, viewId).props?.camera3d;
  if (!camera) throw new Error("no camera");
  const { scene, frame } = buildViewScene(m, viewId);
  const cam = cameraFrame(camera);
  const lines = scene.primitives.filter((p): p is Line => p.kind === "line" && !p.dash);
  return { lines, paper: (q) => { const d = cam.project(q); return modelToPaper(frame, { x: d.u, y: d.v }); } };
}

/** How much of the paper segment a..b (0..1) solid printed lines lie along. */
function coverage(lines: readonly Line[], a: Vec2, b: Vec2, tolMm = 0.25): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) throw new Error("degenerate segment");
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const off = (q: Vec2) => Math.abs((q.x - a.x) * uy - (q.y - a.y) * ux);
  const along = (q: Vec2) => (q.x - a.x) * ux + (q.y - a.y) * uy;
  const spans: Array<[number, number]> = [];
  for (const l of lines) {
    if (off(l.a) > tolMm || off(l.b) > tolMm) continue;
    const t0 = Math.max(0, Math.min(along(l.a), along(l.b)));
    const t1 = Math.min(len, Math.max(along(l.a), along(l.b)));
    if (t1 > t0) spans.push([t0, t1]);
  }
  spans.sort((p, q) => p[0] - q[0]);
  let total = 0;
  let end = 0;
  for (const [t0, t1] of spans) {
    if (t1 <= end) continue;
    total += t1 - Math.max(t0, end);
    end = t1;
  }
  return total / len;
}

const SW: Omit<View3dCamera, "target" | "eye"> = { up: { x: 0, y: 0, z: 1 }, fovDeg: 45, orthoHeightMm: 30_000 };
const fromSouthWest = (target: P3): View3dCamera => ({ ...SW, target, eye: { x: target.x - 30_000, y: target.y - 30_000, z: target.z + 30_000 } });
const fromAbove = (target: P3): View3dCamera => ({ eye: { x: target.x, y: target.y, z: target.z + 50_000 }, target, up: { x: 0, y: 1, z: 0 }, fovDeg: 45, orthoHeightMm: 30_000 });

describe("printed 3D views draw floors, roofs and ceilings", () => {
  test("a two-storey box from the south-west: the floor's and the roof's edges print", () => {
    const m = twoStoreyBox();
    const whole = box({ x: -2000, y: -2000, z: -1000 }, { x: 12_000, y: 10_000, z: 10_000 });
    m.ok({ type: "create_3d_view", viewId: "v-sw", name: "Box from the south-west", camera: fromSouthWest({ x: 5000, y: 4000, z: 4000 }), cropBox: whole });
    const { lines, paper } = printed(m.head, "v-sw");
    // The floor's south and west top edges stand 300 mm proud of the walls; its front bottom edge shows below them.
    expect(coverage(lines, paper({ x: -300, y: -300, z: WALL_H }), paper({ x: 10_300, y: -300, z: WALL_H }))).toBeGreaterThan(0.95);
    expect(coverage(lines, paper({ x: -300, y: -300, z: WALL_H }), paper({ x: -300, y: 8300, z: WALL_H }))).toBeGreaterThan(0.95);
    expect(coverage(lines, paper({ x: -300, y: -300, z: WALL_H - 200 }), paper({ x: 10_300, y: -300, z: WALL_H - 200 }))).toBeGreaterThan(0.95);
    // The roof (the Architecture add-on's flat roof, 250 mm thick on the Roof level) prints all round its near edges.
    const roofTop = 2 * WALL_H + 250;
    expect(coverage(lines, paper({ x: -600, y: -600, z: roofTop }), paper({ x: 10_600, y: -600, z: roofTop }))).toBeGreaterThan(0.95);
    expect(coverage(lines, paper({ x: -600, y: -600, z: roofTop }), paper({ x: -600, y: 8600, z: roofTop }))).toBeGreaterThan(0.95);
    expect(coverage(lines, paper({ x: 10_600, y: -600, z: roofTop }), paper({ x: 10_600, y: 8600, z: roofTop }))).toBeGreaterThan(0.95);
    // Behind the roof's far corner nothing of the Level 2 walls shows: the roof hides their tops.
    expect(coverage(lines, paper({ x: 0, y: 8000, z: 2 * WALL_H }), paper({ x: 10_000, y: 8000, z: 2 * WALL_H }))).toBeLessThan(0.05);
  });

  test("from above, cut at Level 2: the floor hides the partition under it and shows the one under its stair hole", () => {
    const m = twoStoreyBox("printed-3d-cut");
    const cut = box({ x: -2000, y: -2000, z: -1000 }, { x: 12_000, y: 10_000, z: WALL_H + 1000 });
    m.ok({ type: "create_3d_view", viewId: "v-top", name: "Level 2 cut from above", camera: fromAbove({ x: 5000, y: 4000, z: 2000 }), cropBox: cut });
    const { lines, paper } = printed(m.head, "v-top");
    // The partition tops are 3 m up: one under the 3.8-4 m floor, one under the stair hole (6-8 m east, 5-7 m north).
    const underFloor = coverage(lines, paper({ x: 2000, y: 2900, z: 3000 }), paper({ x: 5000, y: 2900, z: 3000 }));
    const underHole = coverage(lines, paper({ x: 6500, y: 5900, z: 3000 }), paper({ x: 7500, y: 5900, z: 3000 }));
    expect(underFloor).toBeLessThan(0.05);
    expect(underHole).toBeGreaterThan(0.95);
    // The stair hole's edges and the floor's outline print.
    expect(coverage(lines, paper({ x: 6000, y: 5000, z: WALL_H }), paper({ x: 8000, y: 5000, z: WALL_H }))).toBeGreaterThan(0.95);
    expect(coverage(lines, paper({ x: -300, y: -300, z: WALL_H }), paper({ x: 10_300, y: -300, z: WALL_H }))).toBeGreaterThan(0.95);

    // Control: without the floor, the same view shows the first partition (over the ceiling at 2.7 m).
    m.ok({ type: "delete_elements", ids: ["floor-2"], policy: "disconnect" });
    const bare = printed(m.head, "v-top");
    expect(coverage(bare.lines, bare.paper({ x: 2000, y: 2900, z: 3000 }), bare.paper({ x: 5000, y: 2900, z: 3000 }))).toBeGreaterThan(0.95);
    // And the ceiling hides what stands under it: a desk-high partition shows only once the ceiling is gone.
    m.ok({ type: "create_element", elementId: "low", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 2000, y: 1500 }, end: { x: 5000, y: 1500 } }, size: { heightMm: 1000, thicknessMm: 200 } });
    const low = printed(m.head, "v-top");
    expect(coverage(low.lines, low.paper({ x: 2000, y: 1400, z: 1000 }), low.paper({ x: 5000, y: 1400, z: 1000 }))).toBeLessThan(0.05);
    m.ok({ type: "delete_elements", ids: ["clg-1"], policy: "disconnect" });
    const open = printed(m.head, "v-top");
    expect(coverage(open.lines, open.paper({ x: 2000, y: 1400, z: 1000 }), open.paper({ x: 5000, y: 1400, z: 1000 }))).toBeGreaterThan(0.95);
  });

  test("the export and camera put a placed slab at its level, including its thickness", () => {
    const m = twoStoreyBox("printed-3d-level");
    const node = extractExportScene(m.head, { kind: "elements", ids: ["floor-2" as never] }, { centerAtOrigin: false }).nodes.find((n) => n.id === "floor-2");
    expect(node).toBeDefined();
    const zs = Array.from(node!.positions).filter((_, i) => i % 3 === 2);
    expect([Math.min(...zs), Math.max(...zs)]).toEqual([WALL_H - 200, WALL_H]);
  });

  test("a box ending inside a holed floor hides the partition under its cut face only", () => {
    const m = twoStoreyBox("printed-3d-through-floor");
    const cut = box({ x: -2000, y: -2000, z: -1000 }, { x: 12_000, y: 10_000, z: WALL_H - 100 });
    m.ok({ type: "create_3d_view", viewId: "v-slice", name: "Halfway through the floor", camera: fromAbove({ x: 5000, y: 4000, z: 2000 }), cropBox: cut });
    const { lines, paper } = printed(m.head, "v-slice");
    expect(coverage(lines, paper({ x: 2000, y: 2900, z: 3000 }), paper({ x: 5000, y: 2900, z: 3000 }))).toBeLessThan(0.05);
    expect(coverage(lines, paper({ x: 6500, y: 5900, z: 3000 }), paper({ x: 7500, y: 5900, z: 3000 }))).toBeGreaterThan(0.95);
  });

  test("an L-shaped floor with a hole prints only its outline and the hole's, with no triangle seams", () => {
    const m = emptyModel("printed-3d-l", [["L1", "Level 1", 0]]);
    const ell = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 3000 }, { x: 3000, y: 3000 }, { x: 3000, y: 7000 }, { x: 0, y: 7000 }];
    const hole = rect(1000, 1000, 2000, 2000);
    m.ok({ type: "create_element", elementId: "ell", kind: "slab", levelId: "L1", placement: { kind: "area", outline: ell, holes: [hole] }, size: { thicknessMm: 250 } });
    const slab = m.head.elements.ell;
    if (!slab) throw new Error("no slab");
    // The planning reads (plans, sections, clash) keep no slab body; the 3D one is a single closed mesh.
    expect(elementSolid(m.head, slab, 0)).toBeNull();
    const solid = viewSolid3d(m.head, slab, 0);
    expect(solid?.pieces).toHaveLength(0);
    const edges = solid?.mesh?.edges ?? [];
    expect(edges.every((e) => e.t1 >= 0)).toBe(true);
    // 10 corners (6 + 4): their top, bottom and upright edges are the creases.
    expect(edges.filter((e) => e.sharp)).toHaveLength(30);
    m.ok({ type: "create_3d_view", viewId: "v-l", name: "L floor from above", camera: fromAbove({ x: 4000, y: 3500, z: 0 }), cropBox: box({ x: -1000, y: -1000, z: -1000 }, { x: 9000, y: 8000, z: 1000 }) });
    const { lines, paper } = printed(m.head, "v-l");
    const ring = (pts: readonly Vec2[]) => pts.map((q, i) => [q, pts[(i + 1) % pts.length] as Vec2] as const);
    for (const [a, b] of [...ring(ell), ...ring(hole)]) expect(coverage(lines, paper({ ...a, z: 0 }), paper({ ...b, z: 0 }))).toBeGreaterThan(0.95);
    // Every printed line lies on the outline or the hole: nothing crosses the floor's top.
    const onEdge = (l: Line) => [...ring(ell), ...ring(hole)].some(([a, b]) => coverage([l], paper({ ...a, z: 0 }), paper({ ...b, z: 0 })) > 0);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((l) => !onEdge(l))).toEqual([]);
  });

  test("a ramp prints along its slope", () => {
    const m = emptyModel("printed-3d-ramp", [["L1", "Level 1", 0]]);
    // 1 in 10 rising north over 6 m: its top runs from 0 at the south edge to 600 mm at the north edge.
    m.ok({ type: "create_element", elementId: "ramp", kind: "slab", levelId: "L1", placement: { kind: "area", outline: rect(0, 0, 4000, 6000), slope: { directionDeg: 90, rise: 0.1 } }, size: { thicknessMm: 200 } });
    m.ok({ type: "create_3d_view", viewId: "v-ramp", name: "Ramp", camera: fromSouthWest({ x: 2000, y: 3000, z: 300 }), cropBox: box({ x: -1000, y: -1000, z: -1000 }, { x: 5000, y: 7000, z: 2000 }) });
    const { lines, paper } = printed(m.head, "v-ramp");
    expect(coverage(lines, paper({ x: 0, y: 0, z: 0 }), paper({ x: 0, y: 6000, z: 600 }))).toBeGreaterThan(0.95);
    expect(coverage(lines, paper({ x: 0, y: 6000, z: 600 }), paper({ x: 4000, y: 6000, z: 600 }))).toBeGreaterThan(0.95);
    // Not flat: the level line at the north edge's height would be a different line.
    expect(coverage(lines, paper({ x: 0, y: 0, z: 600 }), paper({ x: 0, y: 6000, z: 600 }))).toBeLessThan(0.5);
  });
});

describe("a 3D view with a camera but no box of its own", () => {
  test("is framed at the model's floors (as the box it prints with), not 0 to 30 ft", () => {
    // Three storeys of 5 m: the roof stands at 15 m, above the old 30 ft (9.1 m) window.
    const m = emptyModel("printed-3d-window", [["L1", "Level 1", 0], ["L2", "Level 2", 5000], ["L3", "Level 3", 10_000], ["RF", "Roof", 15_000]]);
    m.ok({ type: "create_element", elementId: "roof", kind: "architecture.roof", levelId: "RF", placement: { kind: "area", outline: rect(0, 0, 10_000, 8000) }, values: {} });
    m.ok({ type: "create_element", elementId: "floor-3", kind: "slab", levelId: "L3", placement: { kind: "area", outline: rect(0, 0, 10_000, 8000) }, size: { thicknessMm: 200 } });
    m.ok({ type: "create_3d_view", viewId: "v-old", name: "Saved before boxes", lookFrom: "south_west" });
    // A view saved before 3D views had boxes: a camera and a plan crop only.
    const saved = view(m.head, "v-old");
    const { cropBox3d: _box, ...props } = saved.props ?? {};
    const legacy: ViewElement = { ...saved, props };
    const model: ModelState = { ...m.head, elements: { ...m.head.elements, [saved.id]: legacy } };
    const camera = legacy.props?.camera3d;
    if (!camera) throw new Error("no camera");
    const printsWith = viewCropBox3d(model, legacy);
    if (!printsWith) throw new Error("no box");
    expect(printsWith.center.z + printsWith.halfSize.z).toBeGreaterThan(15_000);
    const window = viewWindowIn(model, legacy);
    expect(window).toEqual(cameraWindow(camera, printsWith));
    // The roof's top corners are inside the frame.
    const frame = cameraFrame(camera);
    for (const q of rect(0, 0, 10_000, 8000)) {
      const d = frame.project({ ...q, z: 15_250 });
      expect(d.v).toBeLessThanOrEqual(window.max.y + 1);
      expect(d.v).toBeGreaterThanOrEqual(window.min.y - 1);
    }
    // The old frame stopped at 30 ft: the roof's top was above it.
    expect(frame.project({ x: 10_000, y: 8000, z: 15_250 }).v).toBeGreaterThan(cameraWindow(camera, { ...printsWith, center: { ...printsWith.center, z: 15 * FT }, halfSize: { ...printsWith.halfSize, z: 15 * FT } }).max.y);
  });
});

describe("hidden lines under a seam", () => {
  /** A face over (u, v) at a constant depth `near`, counter-clockwise. */
  const flat = (owner: string, poly: ReadonlyArray<readonly [number, number]>, near: number): Face => {
    const pts = poly.map(([u, v]) => ({ u, v, near }));
    const us = pts.map((q) => q.u);
    const vs = pts.map((q) => q.v);
    return { owner, piece: -2, poly: pts, a: 0, b: 0, c: near, minU: Math.min(...us), minV: Math.min(...vs), maxU: Math.max(...us), maxV: Math.max(...vs), light: 1, meanNear: near };
  };

  test("a shallow face ending beside a real opening leaves that opening visible in either direction", () => {
    const index = new FaceIndex(cellFor(0, 0, 10_000, 1000));
    // At v=500 the first face ends at u=4000. Its 0.5 mm inset ends about
    // 250 mm earlier, so testing only the gap midpoint mistakes it for a seam.
    index.add(flat("a", [[0, 0], [4100, 0], [4100, 499.8], [0, 508]], 100));
    index.add(flat("b", [[4200, 0], [10_000, 0], [10_000, 1000], [4200, 1000]], 100));
    for (const u of [1000, 9000]) {
      const gap = splitHidden({ u, v: 500, near: 0 }, { u: 10_000 - u, v: 500, near: 0 }, index).visible;
      expect(gap).toHaveLength(1);
      const ends = gap[0]!.map((q) => q.u);
      expect(Math.min(...ends)).toBeLessThanOrEqual(4000);
      expect(Math.max(...ends)).toBeGreaterThanOrEqual(4200);
    }
  });

  test("a line under two faces that share an edge stays hidden where it crosses the edge at a shallow angle", () => {
    // Two triangles of one floor meet along the diagonal (0, 0)-(10 000, 1000), 10 m long and 1 m across.
    const index = new FaceIndex(cellFor(0, 0, 10_000, 1000));
    index.add(flat("floor", [[0, 0], [10_000, 0], [10_000, 1000]], 100));
    index.add(flat("floor", [[0, 0], [10_000, 1000], [0, 1000]], 100));
    // A line below the floor along v = 500 crosses the diagonal at about 6 degrees: covered on both sides of it.
    const under = splitHidden({ u: 1000, v: 500, near: 0 }, { u: 9000, v: 500, near: 0 }, index);
    expect(under.visible).toEqual([]);
    // A line that crosses a real gap between two faces still shows in it.
    const apart = new FaceIndex(cellFor(0, 0, 10_000, 1000));
    apart.add(flat("a", [[0, 0], [4000, 0], [4000, 1000], [0, 1000]], 100));
    apart.add(flat("b", [[6000, 0], [10_000, 0], [10_000, 1000], [6000, 1000]], 100));
    const gap = splitHidden({ u: 1000, v: 500, near: 0 }, { u: 9000, v: 500, near: 0 }, apart).visible;
    expect(gap).toHaveLength(1);
    expect(gap[0]![0].u).toBeCloseTo(4000 - 0.5, 3);
    expect(gap[0]![1].u).toBeCloseTo(6000 + 0.5, 3);
  });
});
