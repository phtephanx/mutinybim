/** @jest-environment node */
import { DEFAULT_SETTINGS, asElementId, asRevision, executeCommand, withUpgradePolicy, type ModelState } from "../src";
import { GLB_EXPORT_TARGET, OBJ_EXPORT_TARGET, STL_EXPORT_TARGET, exportGlb, exportObj, exportStl } from "../src/formats";
import { writeObj } from "../src/export/mesh-writers";

const x = 400_000_000, y = 4_540_000_000;
const scope = { kind: "elements", ids: [asElementId("survey")] } as const;

function fixture(easting = x, northing = y) {
  const empty: ModelState = { modelId: "survey", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = executeCommand(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  if (!level.ok) throw Error(level.error.message);
  const wall = withUpgradePolicy(() => true, () => executeCommand(level.model, {
    type: "create_element", elementId: "survey", kind: "wall", levelId: "L1",
    placement: { kind: "line", start: { x: easting, y: northing }, end: { x: easting + 2150, y: northing } },
    size: { thicknessMm: 200, heightMm: 3100 },
  }));
  if (!wall.ok) throw Error(wall.error.message);
  return { model: wall.model, scope, project: { id: "survey", name: "Survey" }, timeStamp: "2026-12-19T00:00:00Z" };
}

it("keeps the absolute coordinates of both faces in direct and registered OBJ exports", () => {
  const input = fixture();
  const options = { centerAtOrigin: false, upAxis: "z", unit: "mm" } as const;
  const target = OBJ_EXPORT_TARGET.write({ ...input, options });
  const direct = exportObj(input.model, scope, options);
  for (const { bytes } of [direct, target]) {
    const vertices = new TextDecoder().decode(bytes).split("\n").filter(l => l.startsWith("v ")).map(l => l.slice(2).split(" ").map(Number));
    expect(new Set(vertices.map(v => v[0]))).toEqual(new Set([x, x + 2150]));
    expect(new Set(vertices.map(v => v[1]))).toEqual(new Set([y - 100, y + 100]));
  }
});

it("centres GLB and STL in world precision before narrowing their vertex buffers", () => {
  const input = fixture();
  const glb = GLB_EXPORT_TARGET.write(input);
  const stl = exportStl(input.model, scope);
  expect(glb.meshManifest.originMm).toEqual([x + 1075, y, 0]);
  for (const { scene } of [glb, stl]) {
    const v = scene.nodes[0]!.positions;
    expect(v).toBeInstanceOf(Float32Array);
    expect(new Set(v.filter((_, i) => i % 3 === 0))).toEqual(new Set([-1075, 1075]));
    expect(new Set(v.filter((_, i) => i % 3 === 1))).toEqual(new Set([-100, 100]));
  }
});

it("warns when a fixed single-precision export can no longer resolve millimetres", () => {
  const input = fixture();
  const fixed = GLB_EXPORT_TARGET.write({ ...input, options: { centerAtOrigin: false } });
  expect(fixed.meshManifest.originMm).toEqual([0, 0, 0]);
  expect(fixed.warnings.join(" ")).toMatch(/single-precision/);
  expect(GLB_EXPORT_TARGET.write(input).warnings.join(" ")).not.toMatch(/single-precision/);
  expect(OBJ_EXPORT_TARGET.write({ ...input, options: { centerAtOrigin: false } }).warnings.join(" ")).not.toMatch(/single-precision/);
});

it("keeps the edges of a fine mesh distinct when writing OBJ in metres", () => {
  const scene = {
    nodes: [{ id: "part", name: "Part", kind: "component", materialIndex: 0,
      positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 0.0004, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]) }],
    materials: [], warnings: [], skipped: { planned: 0, noGeometry: 0, noProvider: 0, noProviderKinds: [] },
    boundsMm: null, triangleCount: 1, vertexCount: 3, centered: false,
  };
  const lines = new TextDecoder().decode(writeObj(scene, { unit: "m", upAxis: "z" })).split("\n");
  expect(lines).toContain("v 0 0.0000004 0");
});

it("checks the resolution of GLB metres and the chosen STL unit as well as scene millimetres", () => {
  // At 16,384 m a single-precision step is 1.953125 mm. These two
  // millimetre positions are distinct in the scene and identical in GLB.
  const input = fixture(16_384_001, 0);
  const options = { centerAtOrigin: false };
  expect(Math.fround(16_384.001)).toBe(Math.fround(16_384.002));
  const glb = GLB_EXPORT_TARGET.write({ ...input, options });
  expect(glb.warnings.join(" ")).toMatch(/single-precision/);
  expect(exportGlb(input.model, scope, options).scene.warnings).toEqual(glb.warnings);
  expect(exportStl(input.model, scope, options).scene.warnings.join(" ")).not.toMatch(/single-precision/);
  for (const unit of ["m", "in", "ft"] as const) {
    const stl = STL_EXPORT_TARGET.write({ ...input, options: { ...options, unit } });
    expect(stl.warnings.join(" ")).toMatch(/single-precision/);
    expect(exportStl(input.model, scope, { ...options, unit }).scene.warnings).toEqual(stl.warnings);
  }
});
