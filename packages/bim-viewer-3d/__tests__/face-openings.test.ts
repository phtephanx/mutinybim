/** @jest-environment node */
import { Ray, Vector3 } from "three";
import { builtinPartType, DEFAULT_SETTINGS, executeCommand, faceOpeningMesh, resolveConnectors, runFacePlacement,
  withUpgradePolicy, type Command, type ModelState, type RunSize } from "@permitzip/bim-kernel";
import { extractExportScene } from "@permitzip/bim-kernel/formats";
import { elementSolids, modelSolids, type Solid } from "../src/native-geometry";

function edit(m: ModelState, cmd: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(m, cmd));
  if (!result.ok) throw new Error(cmd.type + ": " + result.error.message);
  return result.model;
}

const z = 6700; // level plus run elevation, mm
const neck = { width: 254, height: 152.4, shape: "rect" as const, diameter: undefined, widthAxis: [1, 0, 0] as [number, number, number] };

function route(size: RunSize, wrap = false) {
  const m: ModelState = { modelId: "openings", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = edit(m, { type: "create_level", levelId: "L", name: "Level", elevationMm: 3700 });
  return edit(level, { type: "route_run", idPrefix: "run", levelId: "L", size, elevationMm: 3000,
    domain: "duct", points: [{ x: 0, y: 0 }, { x: 4000, y: 0 }], system: { id: "sa", kind: "supply_air" },
    insulation: wrap ? { kind: "wrap", thicknessMm: 25 } : null });
}

const id = "run-s1";
function mount(m: ModelState, face: "left" | "right" | "bottom" | "top", round = false) {
  const host = m.elements[id];
  if (host?.kind !== "run_segment") throw new Error("Missing run");
  const type = builtinPartType(face === "bottom" || face === "top" ? "builtin:supply-diffuser-10@1" : "builtin:sidewall-register-10x6@1")!.definition;
  const partType = round ? type : { ...type, connectors: [{ ...type.connectors[0]!, ...neck }] };
  const pose = runFacePlacement(host, 2000, face, resolveConnectors(partType)[0]!, partType.connectors[0]?.widthAxis);
  if ("refused" in pose) throw new Error(pose.refused);
  const free = edit(m, { type: "place_part", partId: face, typeId: "type-" + face, partType, levelId: "L", ...pose });
  return edit(free, { type: "attach_run_face", segmentId: id, partId: face, connectorId: "neck", fittingId: "tap-" + face, s: 2000, face });
}

type Mesh = { positions: ArrayLike<number>; indices: ArrayLike<number> };
function world(solid: Solid): Mesh {
  if (!solid.mesh) throw new Error("Still drawing an uncut " + solid.shape);
  const { positions, indices } = solid.mesh;
  const out: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    out.push((positions[i]! + solid.center[0]) * 1000, -(positions[i + 2]! + solid.center[2]) * 1000, (positions[i + 1]! + solid.center[1]) * 1000);
  }
  return { positions: out, indices };
}

// Start inside. A ray must hit the far side, unless that side has its own opening.
function hit({ positions, indices }: Mesh, x: number, across: number, side = 1, vertical = false) {
  const ray = new Ray(new Vector3(x, vertical ? across : 0, z + (vertical ? 0 : across)),
    new Vector3(0, vertical ? 0 : side, vertical ? side : 0));
  const vertex = (k: number) => new Vector3().fromArray(positions, indices[k]! * 3);
  for (let k = 0; k < indices.length; k += 3) {
    if (ray.intersectTriangle(vertex(k), vertex(k + 1), vertex(k + 2), false, new Vector3())) return true;
  }
  return false;
}

function exported(m: ModelState) {
  return extractExportScene(m, { kind: "elements", ids: [m.elements[id]!.id] }, { centerAtOrigin: false }).nodes[0]!;
}

test.each([14, 18])("opposed 10 by 6 openings in a %i inch run, in the viewer and export", diameter => {
  const bare = route({ shape: "round", diameter: diameter * 25.4 });
  expect(modelSolids(bare).find(s => s.elementId === id)?.shape).toBe("cylinder");
  const m = mount(mount(bare, "left"), "right");
  const solids = modelSolids(m);
  for (const mesh of [exported(m), world(solids.find(s => s.elementId === id)!)]) {
    for (const side of [-1, 1]) {
      expect(hit(mesh, 2001, 1, side)).toBe(false);
      expect(hit(mesh, 2126, -75, side)).toBe(false);
      expect(hit(mesh, 1872, 0, side)).toBe(true);
      expect(hit(mesh, 2001, 77, side)).toBe(true);
    }
  }
  expect(solids.filter(s => s.elementId.startsWith("tap-"))).toEqual([]);
});

test.each(["rect", "oval"] as const)("round opening on one %s face cuts through wrap and follows the tap", shape => {
  const m = mount(route({ shape, width: 500, height: 300 }, true), "left", true);
  const solids = elementSolids(m.elements[id]!, undefined, m);
  expect(solids.map(s => s.group)).toEqual(["duct", "insulation"]);
  for (const mesh of [exported(m), ...solids.map(world)]) {
    expect(hit(mesh, 2001, 1)).toBe(false);
    expect(hit(mesh, 2001, 1, -1)).toBe(true);
    expect(hit(mesh, 2050, 50)).toBe(false); // nominal 6-inch round neck
    expect(hit(mesh, 2060, 60)).toBe(true);
  }
  const moved = edit(m, { type: "slide_branch", tapId: "tap-left", s: 1000 });
  const after = world(modelSolids(moved).find(s => s.elementId === id)!);
  expect(hit(after, 2001, 1)).toBe(true);
  expect(hit(after, 1001, 1)).toBe(false);
  const free = edit(moved, { type: "disconnect_run", elementId: "left", port: "neck" });
  expect(hit(exported(free), 1001, 1)).toBe(true);
});

test.each(["top", "bottom"] as const)("the %s opening is wider across the run", face => {
  const m = mount(route({ shape: "oval", width: 500, height: 300 }), face);
  const side = face === "top" ? 1 : -1;
  const mesh = exported(m);
  expect(hit(mesh, 2075, -126, side, true)).toBe(false);
  expect(hit(mesh, 2077, 1, side, true)).toBe(true);
  expect(hit(mesh, 2001, 128, side, true)).toBe(true);
  expect(hit(mesh, 2001, 1, -side, true)).toBe(true);
});

// Every exposed edge must be on a connector perimeter. This catches cracks
// between strips, seams that run to an end cap, or accidental internal caps.
test("the only open edges are on the two projected cut lines", () => {
  const m = mount(mount(route({ shape: "round", diameter: 355.6 }), "left"), "right");
  const seg = m.elements[id];
  if (seg?.kind !== "run_segment") throw new Error("Missing run");
  const { positions, indices } = faceOpeningMesh(m.elements, seg)!;
  const edges = new Set<string>();
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i]!;
    const b = indices[i % 3 === 2 ? i - 2 : i + 1]!;
    expect(a).not.toBe(b);
    if (!edges.delete(b + "," + a)) edges.add(a + "," + b);
  }
  expect(edges.size).toBeGreaterThan(8);
  for (const edge of edges) {
    for (const i of edge.split(",").map(Number)) {
      const dx = Math.abs(positions[3 * i]! - 2000);
      const y = positions[3 * i + 1]!;
      const dz = Math.abs(positions[3 * i + 2]! - 3000);
      expect(Math.max(dx / 127, dz / 76.2)).toBeCloseTo(1, 6);
      expect(Math.hypot(y, dz)).toBeCloseTo(177.8, 6);
    }
  }
});
