/** @jest-environment node */
import * as THREE from "three";
import { asElementId, type CropBox3d } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { firstKeptHit } from "../src/crop-box";
import { batchMeshSolids, type MeshBatch } from "../src/mesh-batches";
import { DEFAULT_ELEVATIONS, type Solid } from "../src/native-geometry";
import { prismsSolid } from "../src/prism-mesh";
import { IdlePace } from "../src/idle-pace";
import { ModelViewer3D } from "../src/viewer";
import { PlanarReflectionController } from "../src/planar-reflections";

installFirstPartyAddOns();

const crop: CropBox3d = { center: { x: 500, y: 0, z: 80 }, halfSize: { x: 500, y: 400, z: 400 }, rotationDeg: 0 };
const beam: Solid = { elementId: asElementId("beam"), version: 1, shape: "box", group: "structure", center: [0, 0.08, 0], size: [1.2, 0.16, 0.08], yaw: 0 };
const outline = [{ x: -600, y: -40 }, { x: 600, y: -40 }, { x: 600, y: 40 }, { x: -600, y: 40 }];

/** The real scene, draw calls, crop changes and redraws with no WebGL context. */
function fixture() {
  const view = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  const scene = new THREE.Scene();
  const nativeRoot = new THREE.Group();
  scene.add(nativeRoot);
  const renderer = { clippingPlanes: [] as THREE.Plane[] };
  const material = new THREE.MeshStandardMaterial();
  const noop = () => undefined;
  Object.assign(view, {
    scene, nativeRoot, renderer, mode: "3d", visualStyle: "shaded", cutPlane: null, sectionPlanes: [], cropBoxPlanes: [],
    planarReflectionController: new PlanarReflectionController(),
    cropOutline: { set: noop }, cameraListeners: [], fragments: { update: noop }, invalidateShadows: noop,
    nativeEntries: [], nativeEntriesByElement: new Map(), instanceSlotsByElement: new Map(), instanceLookup: new Map(),
    batchedIds: new Set(), material: () => material, palette: { edge: new THREE.LineBasicMaterial() },
    elevations: DEFAULT_ELEVATIONS, authoredLevels: null, hiddenGroups: new Set(), hiddenElements: new Set(),
    displayContext: null, categoryView: null, travelGhostRoot: new THREE.Group(), groupRoot: new THREE.Group(),
    markPlanFootprintsStale: noop, drawHighlight: noop, drawOverlay: noop, drawPlanSymbols: noop,
    drawCadUnderlays: noop, refreshOrbitFallback: noop,
  });
  const draw = view as unknown as {
    drawSolid(s: Solid, material: THREE.Material, outline: boolean): void;
    drawBatch(b: MeshBatch): void;
    drawInstanced(solids: Solid[], tone: () => string, material: () => THREE.Material): void;
  };
  function hit(origin: THREE.Vector3, direction: THREE.Vector3) {
    scene.updateMatrixWorld(true);
    const hits = new THREE.Raycaster(origin, direction).intersectObject(scene, true);
    return firstKeptHit(hits.filter(h => h.object instanceof THREE.Mesh), renderer.clippingPlanes);
  }
  const front = (height = 0.08, depth = 0) => hit(new THREE.Vector3(-0.9, height, depth), new THREE.Vector3(1, 0, 0));
  return { view, draw, nativeRoot, scene, renderer, material, hit, front };
}

it("closes the cut of #980 with the beam's own material and releases only the transient fill", () => {
  const { view, draw, nativeRoot, material, front, hit } = fixture();
  const s = prismsSolid(beam.elementId, 1, "structure", [{ outline, z0: 0, z1: 160 }])!;
  const original = s.mesh!.positions.slice();
  draw.drawSolid(s, material, true);
  expect(front()?.point.x).toBeCloseTo(-0.6);
  view.setCropBox(crop, { crop: true, show: false });
  const face = front()!;
  expect(face.point.x).toBeCloseTo(0, 2);
  expect(face.face?.normal.x).toBeCloseTo(-1);
  expect(face.object.parent?.userData.nonPickable).toBe(true);
  expect((face.object as THREE.Mesh).material).toBe(material);
  expect(nativeRoot.children).toHaveLength(1);
  expect(front(0.08, 0.045)).toBeNull();
  expect(hit(new THREE.Vector3(0.3, 0.08, -1), new THREE.Vector3(0, 0, 1))?.point.z).toBeCloseTo(-0.04);
  const dispose = jest.spyOn((face.object as THREE.Mesh).geometry, "dispose");
  const disposeMaterial = jest.spyOn(material, "dispose");
  view.setCropBox(crop, { crop: true, show: true });
  expect(front()?.object).toBe(face.object);
  view.setCropBox(crop, { crop: false, show: true });
  expect(front()?.point.x).toBeCloseTo(-0.6);
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(disposeMaterial).not.toHaveBeenCalled();
  expect(s.mesh!.positions).toEqual(original);
});

it("refreshes all replaced fallback cuts just once before rendering the next frame", async () => {
  const { view, draw, renderer, material, scene } = fixture();
  const camera = new THREE.PerspectiveCamera();
  const noop = () => undefined;
  const mount = jest.fn((_root: unknown, _id: string, _asset: unknown, _pose: unknown, loaded: () => void) => loaded());
  Object.assign(view, {
    visualFallbackMeshes: new Map(), visualAssetRoot: new THREE.Group(),
    visualAssetModulePromise: Promise.resolve({}), visualAssetManager: { mount },
    controls: { update: noop }, stepWalk: noop, camera: () => camera, size: () => ({ width: 800, height: 600 }),
    origin: { visible: false }, originAxes: {}, cropOutline: { set: noop, object: { visible: false } },
    lastRenderedCamPos: camera.position.clone(), lastRenderedCamQuat: camera.quaternion.clone(),
    toneNewReferenceMaterials: noop, fpsWindow: [], frameCount: 0, pace: new IdlePace(),
  });
  for (const id of ["first", "second"]) {
    draw.drawSolid({ ...beam, elementId: asElementId(id), visualAsset: { format: "glb", uri: "/asset.glb" },
      visualAnchor: { position: beam.center, yaw: 0 } }, material, false);
  }
  view.setCropBox(crop);
  const caps = scene.children.find(child => child.userData.nonPickable)!;
  expect(caps.children).toHaveLength(1);
  const clear = jest.spyOn(caps, "clear");
  const render = jest.fn(() => expect(caps.children).toHaveLength(0));
  Object.assign(renderer, { render, info: { reset: noop } });
  await Promise.resolve();
  expect(mount).toHaveBeenCalledTimes(2);
  expect(clear).not.toHaveBeenCalled();
  const viewer = view as unknown as { tick(): void };
  viewer.tick();
  viewer.tick();
  expect(render).toHaveBeenCalledTimes(2);
  expect(clear).toHaveBeenCalledTimes(1);
});

it("tracks a crop set before loading, native edits, hidden groups and model replacement", () => {
  const { view, front } = fixture();
  const log = twoLevels("crop redraw");
  log.ok({
    type: "create_element", kind: "beam", elementId: "beam", levelId: "L1", size: { widthMm: 80, depthMm: 160 },
    placement: { kind: "line", start: { x: -600, y: 0 }, end: { x: 600, y: 0 } },
  });
  const placeAt = (y: number) => log.ok({
    type: "set_element_placement", elementId: "beam",
    placement: { kind: "line", levelId: "L1", start: { x: -600, y }, end: { x: 600, y }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
  });
  placeAt(0);
  view.setCropBox(crop);
  view.setAuthored(log.head);
  expect(front()?.point.x).toBeCloseTo(0, 2);
  view.setGroupVisible("structure", false);
  view.setAuthored(log.head);
  expect(front()).toBeNull();
  view.setGroupVisible("structure", true);
  placeAt(200);
  view.setAuthored(log.head);
  expect(front()).toBeNull();
  expect(front(0.08, -0.2)?.point.x).toBeCloseTo(0, 2);
  view.setAuthored(twoLevels("different").head);
  expect(front(0.08, -0.2)).toBeNull();
});

it("sections a pitched roof at its actual height and follows a moved plane", () => {
  const { view, draw, material, front } = fixture();
  const tilt = { at: { x: -600, y: 0 }, rise: { x: 0.5, y: 0 } };
  draw.drawSolid(prismsSolid(beam.elementId, 1, "structure", [{ outline, z0: 0, z1: 160, tilt0: tilt, tilt1: tilt }])!, material, false);
  view.setCropBox(crop);
  expect(front(0.38)?.point.x).toBeCloseTo(0, 2);
  expect(front(0.08)).toBeNull();
  view.setCropBox({ ...crop, center: { ...crop.center, x: 200 } });
  expect(front(0.23)?.point.x).toBeCloseTo(-0.3, 2);
});

it("fills all six outward faces of a rotated crop inside a solid, with no overhang", () => {
  const { view, draw, material, renderer, scene, hit } = fixture();
  draw.drawSolid({ ...beam, center: [0, 0, 0], size: [3, 3, 3] }, material, false);
  view.setCropBox({ center: { x: 0, y: 0, z: 0 }, halfSize: { x: 400, y: 300, z: 200 }, rotationDeg: 35 });
  expect(renderer.clippingPlanes).toHaveLength(6);
  for (const plane of renderer.clippingPlanes) {
    const face = hit(plane.normal.clone().multiplyScalar(-2), plane.normal)!;
    expect(plane.distanceToPoint(face.point)).toBeCloseTo(0, 3);
    expect(face.face?.normal.dot(plane.normal)).toBeCloseTo(-1);
  }
  const fills = scene.children.find(child => child.userData.nonPickable)!;
  const pos = (fills.children[0] as THREE.Mesh).geometry.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(pos, i);
    expect(renderer.clippingPlanes.every(plane => plane.distanceToPoint(p) >= -1e-6)).toBe(true);
  }
});

it("keeps a through-hole open and includes the second wall in a shared draw", () => {
  const { view, draw, hit } = fixture();
  const square = (r: number) => [{ x: -r, y: -r }, { x: r, y: -r }, { x: r, y: r }, { x: -r, y: r }];
  const a = prismsSolid(asElementId("a"), 1, "wall", [{ outline: square(600).map(p => ({ ...p, x: p.x + 2000 })), z0: 0, z1: 160 }])!;
  const b = prismsSolid(asElementId("b"), 1, "wall", [{ outline: square(600), holes: [square(200)], z0: 0, z1: 160 }])!;
  draw.drawBatch(batchMeshSolids([a, b], () => "wall").batches[0]!);
  view.setCropBox({ center: { x: 1000, y: 0, z: -120 }, halfSize: { x: 2000, y: 800, z: 200 }, rotationDeg: 0 });
  const above = (x: number) => hit(new THREE.Vector3(x, 1, 0), new THREE.Vector3(0, -1, 0));
  expect(above(2)?.point.y).toBeCloseTo(0.08, 2);
  expect(above(0.4)?.point.y).toBeCloseTo(0.08, 2);
  expect(above(0)).toBeNull();
  expect(above(1)).toBeNull();
});

it("uses the transformed instance, and repeated crop edits skip distant bins", () => {
  const { view, draw, nativeRoot, material, hit } = fixture();
  const remote: Solid = { ...beam, elementId: asElementId("remote"), center: [100, 0, 0] };
  const here: Solid = { ...beam, center: [20, 2, 0], pitch: Math.PI / 6 };
  draw.drawInstanced([remote, here], () => "normal", () => material);
  const instance = nativeRoot.children[0] as THREE.InstancedMesh;
  const read = jest.spyOn(instance, "getMatrixAt");
  view.setCropBox({ ...crop, center: { x: 20500, y: 0, z: 2000 } });
  view.setCropBox({ ...crop, center: { x: 20700, y: 0, z: 2000 } });
  expect(read.mock.calls.map(([slot]) => slot)).toEqual([1, 1]);
  const face = hit(new THREE.Vector3(19, 2.12, 0), new THREE.Vector3(1, 0, 0));
  expect(face?.point.x).toBeCloseTo(20.2, 2);
});

it("follows a cylinder's sides instead of closing the corners of its bounding box", () => {
  const { view, draw, material, front } = fixture();
  draw.drawSolid({ ...beam, shape: "cylinder", size: [1.2, 0.16, 0.16] }, material, false);
  view.setCropBox(crop);
  expect(front(0.10, 0.04)?.point.x).toBeCloseTo(0, 2);
  expect(front(0.15, 0.07)).toBeNull();
});

it("keeps overlapping closed prisms in the same mesh solid at the cut", () => {
  const { view, draw, material, front } = fixture();
  draw.drawSolid(prismsSolid(beam.elementId, 1, "structure", [
    { outline, z0: 0, z1: 120 },
    { outline, z0: 40, z1: 160 },
  ])!, material, false);
  view.setCropBox(crop);
  for (const height of [0.02, 0.08, 0.14]) expect(front(height)?.point.x).toBeCloseTo(0, 2);
});

it("leaves transparent materials, arbitrary open meshes and uncut solids alone", () => {
  const { view, draw, scene, material } = fixture();
  draw.drawSolid(beam, new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 }), false);
  draw.drawSolid({ ...beam, center: [0.5, 0.08, 0], size: [0.5, 0.16, 0.08] }, material, false);
  const open = prismsSolid(beam.elementId, 1, "structure", [{ outline, z0: 0, z1: 160 }])!;
  draw.drawSolid({ ...open, mesh: { positions: open.mesh!.positions, indices: open.mesh!.indices.slice(6) } }, material, false);
  view.setCropBox(crop);
  expect(scene.children.find(child => child.userData.nonPickable)?.children).toHaveLength(0);
  view.setCropBox(null);
  expect(scene.children).toHaveLength(1);
});

it("shares repeated mesh buffers per draw while keeping both placements pickable and disposing each buffer once", () => {
  const { view, nativeRoot, hit } = fixture();
  const log = twoLevels("reused shapes");
  for (const [elementId, y] of [["a", 0], ["b", 1000]] as const) {
    const placement = { kind: "line", start: { x: -600, y }, end: { x: 600, y } };
    log.ok({ type: "create_element", kind: "beam", elementId, levelId: "L1", size: { widthMm: 80, depthMm: 160 }, placement });
    log.ok({
      type: "set_element_placement", elementId,
      placement: { ...placement, levelId: "L1", startOffsetMm: 0, endOffsetMm: 100, lateral: "center", vertical: "bottom" },
    });
  }
  view.setAuthored(log.head);
  const body = (id: string) => nativeRoot.children.find(child => child.userData.elementId === id) as THREE.Mesh;
  const edges = (id: string) => (body(id).children[0] as THREE.LineSegments).geometry;
  expect(body("a")).not.toBe(body("b"));
  expect(body("a").geometry).toBe(body("b").geometry);
  expect(edges("a")).toBe(edges("b"));
  const fromAbove = (z: number) => hit(new THREE.Vector3(0, 2, z), new THREE.Vector3(0, -1, 0))?.object;
  expect(fromAbove(0)).toBe(body("a"));
  expect(fromAbove(-1)).toBe(body("b"));
  const prior = body("a").geometry;
  const disposeBody = jest.spyOn(prior, "dispose");
  const disposeEdges = jest.spyOn(edges("a"), "dispose");
  view.setAuthored(twoLevels("different").head);
  expect(disposeBody).toHaveBeenCalledTimes(1);
  expect(disposeEdges).toHaveBeenCalledTimes(1);
  expect(fromAbove(0)).toBeUndefined();
  view.setAuthored(log.head);
  expect(body("a").geometry).not.toBe(prior);
});
