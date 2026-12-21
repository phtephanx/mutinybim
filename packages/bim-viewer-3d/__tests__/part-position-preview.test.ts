/**
 * @jest-environment node
 *
 * A local position scrub swaps only FD-1's modeled solids and restores them
 * when the preview clears.
 */
import * as THREE from "three";
import { DEFAULT_SETTINGS, executeCommand, exampleFoldingLeaves, partClearances, setPartMeshProvider, withUpgradePolicy, type ModelState, type PartInstance } from "@permitzip/bim-kernel";
import { MeshCache } from "@permitzip/bim-geometry";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { DEFAULT_ELEVATIONS, elementSolids } from "../src/native-geometry";
import { kernelToScene } from "../src/coords";
import { ModelViewer3D } from "../src/viewer";
import { ViewerPalette } from "../src/viewer-colors";

let model: ModelState;
let part: PartInstance;

beforeAll(async () => {
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  const definition = exampleFoldingLeaves();
  let state: ModelState = {
    modelId: "fd1-position-preview",
    revision: 0 as ModelState["revision"],
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  const run = (command: Parameters<typeof executeCommand>[1]) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(state, command));
    if (!result.ok) throw new Error(result.error.message);
    state = result.model;
  };
  run({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  run({
    type: "place_part",
    partId: "fd1",
    typeId: "fd-type",
    partType: definition,
    levelId: "L1",
    position: { x: 0, y: 0 },
    mark: "FD-1",
    values: { fold_q: 0 },
  });
  model = state;
  const placed = model.elements.fd1;
  if (placed?.kind !== "part") throw new Error("FD-1 was not placed");
  part = placed;
});

afterAll(() => setPartMeshProvider(null));

function viewerStub() {
  const viewer = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  const previewRoot = new THREE.Group();
  const travelRoot = new THREE.Group();
  const originalSolids = elementSolids(part, DEFAULT_ELEVATIONS, model);
  const savedObjects = originalSolids.map((solid) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(solid.mesh?.positions ?? new Float32Array(), 3));
    if (solid.mesh) geometry.setIndex(new THREE.BufferAttribute(solid.mesh.indices, 1));
    return Object.assign(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()), { userData: { elementId: part.id } });
  });
  const other = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  Object.assign(viewer, {
    lastAuthored: { accepted: model, view: model },
    positionPreviewRoot: previewRoot,
    travelGhostRoot: travelRoot,
    travelGhostMaterial: null,
    travelGhostSelection: null,
    positionPreview: null,
    nativeEntries: [...savedObjects.map(object => ({ object, elementId: part.id })), { object: other, elementId: "other" }],
    nativeEntriesByElement: new Map([[part.id, savedObjects.map(object => ({ object, elementId: part.id }))]]),
    instanceSlotsByElement: new Map(),
    instanceLookup: new Map(),
    solidsById: new Map([[part.id, originalSolids]]),
    hiddenElements: new Set(),
    hiddenGroups: new Set(),
    authoredLevels: null,
    elevations: DEFAULT_ELEVATIONS,
    palette: new ViewerPalette({ hover: "#31a4df", edges: "#243348" }),
    material: () => new THREE.MeshStandardMaterial(),
    keepInPlanCut: jest.fn(),
    invalidateShadows: jest.fn(),
  });
  return { viewer, savedObjects, other, previewRoot, travelRoot };
}

function previewVertices(root: THREE.Group): number[][] {
  return root.children.map((mesh) => {
    const positions = (mesh as THREE.Mesh).geometry.getAttribute("position");
    return Array.from(positions.array as ArrayLike<number>);
  });
}

function rayViewerStub() {
  const viewer = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  const nativeRoot = new THREE.Group();
  const previewRoot = new THREE.Group();
  const normal = new THREE.MeshBasicMaterial({ color: 0x555555 });
  const selected = new THREE.MeshBasicMaterial({ color: 0x3366ff });
  const originalSolids = elementSolids(part, DEFAULT_ELEVATIONS, model);
  const savedObjects = originalSolids.map((solid) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(solid.mesh?.positions ?? new Float32Array(), 3));
    if (solid.mesh) geometry.setIndex(new THREE.BufferAttribute(solid.mesh.indices, 1));
    const object = new THREE.Mesh(geometry, normal);
    object.position.set(...solid.center);
    object.rotation.y = solid.yaw;
    object.userData.elementId = part.id;
    nativeRoot.add(object);
    return object;
  });
  const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 100);
  camera.position.set(0, 20, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const solidById = new Map<string, ReturnType<typeof elementSolids>[number][]>();
  solidById.set(part.id, originalSolids);
  Object.assign(viewer, {
    lastAuthored: { accepted: model, view: model },
    positionPreviewRoot: previewRoot,
    nativePickRoots: [nativeRoot, previewRoot],
    positionPreview: null,
    nativeRoot,
    nativeEntries: [
      ...savedObjects.map((object) => ({ object, elementId: part.id })),
    ],
    nativeEntriesByElement: new Map([[part.id, savedObjects.map((object) => ({ object, elementId: part.id }))]]),
    instanceSlotsByElement: new Map(),
    instanceLookup: new Map(),
    hiddenGroups: new Set(),
    hiddenElements: new Set(),
    solidsById: solidById,
    elevations: DEFAULT_ELEVATIONS,
    palette: new ViewerPalette(),
    material: () => selected,
    renderer: { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 1000 }) }, clippingPlanes: [] },
    raycaster: new THREE.Raycaster(),
    mode: "3d",
    projection: "orthographic",
    orthoView: camera,
    ortho: camera,
    pickPlanNearMiss: jest.fn(() => null),
    invalidateShadows: jest.fn(),
  });
  return { viewer, savedObjects, previewRoot, camera, selected };
}

function screenAt(camera: THREE.Camera, xMm: number, yMm: number) {
  const p = new THREE.Vector3(xMm / 1000, 1.8, -yMm / 1000).project(camera);
  return { x: ((p.x + 1) / 2) * 1000, y: ((1 - p.y) / 2) * 1000 };
}

function savedAndInstancedLookupViewer() {
  const { viewer } = viewerStub();
  const instance = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 3);
  const matrices = [
    new THREE.Matrix4().makeTranslation(3, 1, 0),
    new THREE.Matrix4().makeTranslation(0, 1, 0),
    new THREE.Matrix4().makeTranslation(-3, 1, 0),
  ];
  matrices.forEach((matrix, index) => instance.setMatrixAt(index, matrix));
  instance.instanceMatrix.needsUpdate = true;
  const slots = [{ object: instance, index: 1 }];
  const owners = ["unrelated-a", part.id, "unrelated-b"] as string[] & { forEach: (callback: (value: string, index: number) => void) => void };
  owners.forEach = () => { throw new Error("unrelated instance slots were scanned"); };
  Object.assign(viewer, {
    nativeEntries: [{ object: instance, elementId: part.id }],
    instanceLookup: new Map([[instance, owners]]),
    nativeEntriesByElement: new Map([[part.id, [{ object: instance, elementId: part.id }]]]),
    instanceSlotsByElement: new Map([[part.id, slots]]),
  });
  return { viewer, instance, matrices };
}

function authoredViewerStub() {
  const viewer = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  const normal = new THREE.MeshBasicMaterial({ color: 0x555555 });
  Object.assign(viewer, {
    lastAuthored: null,
    positionPreviewRoot: new THREE.Group(),
    travelGhostRoot: new THREE.Group(),
    travelGhostMaterial: null,
    travelGhostSelection: null,
    positionPreview: null,
    nativeRoot: new THREE.Group(),
    nativeEntries: [],
    nativeEntriesByElement: new Map(),
    instanceSlotsByElement: new Map(),
    instanceLookup: new Map(),
    hiddenGroups: new Set(),
    hiddenElements: new Set(),
    elevations: DEFAULT_ELEVATIONS,
    palette: new ViewerPalette(),
    groupRoot: new THREE.Group(),
    highlightRoot: new THREE.Group(),
    selectedRoot: new THREE.Group(),
    groupIds: null,
    highlightIds: null,
    selected: null,
    selectedOverlayShown: false,
    groundShadowPlane: null,
    planFootprintsStale: true,
    planFootprintsIdle: null,
    displayContext: null,
    categoryView: null,
    mode: "3d",
    drawHighlight: jest.fn(),
    drawOverlay: jest.fn(),
    resolveDisplay: () => new Map(),
    material: () => normal,
    authoredBox: () => new THREE.Box3(),
    keepInPlanCut: jest.fn(),
    drawPlanSymbols: jest.fn(),
    drawCadUnderlays: jest.fn(),
    invalidateShadows: jest.fn(),
    refreshOrbitFallback: jest.fn(),
  });
  return viewer;
}

it("moves the real FD-1 modeled leaves through private poses and restores the saved geometry on clear", () => {
  const { viewer, savedObjects, other, previewRoot } = viewerStub();

  const refusal = viewer.setPositionPreview(part.id, { values: { fold_q: 0.5 } });
  expect(refusal).toBeNull();
  expect(savedObjects.every((object) => !object.visible)).toBe(true);
  expect(other.visible).toBe(true);
  const halfOpen = previewVertices(previewRoot);
  expect(halfOpen.length).toBeGreaterThan(0);

  const closedGeometry = elementSolids(part, DEFAULT_ELEVATIONS, model);
  const closedVertices = closedGeometry.map((solid) => Array.from(solid.mesh?.positions ?? []));
  const halfGeometry = elementSolids({ ...part, values: { ...part.values, fold_q: 0.5 } }, DEFAULT_ELEVATIONS, model);
  const halfVertices = halfGeometry.map((solid) => Array.from(solid.mesh?.positions ?? []));
  expect(halfVertices).not.toEqual(closedVertices);
  expect(halfOpen).toEqual(halfVertices);

  expect(viewer.setPositionPreview(part.id, { values: { fold_q: 0.75 } })).toBeNull();
  const threeQuarter = previewVertices(previewRoot);
  expect(threeQuarter).not.toEqual(halfOpen);
  expect(other.visible).toBe(true);

  expect(viewer.setPositionPreview(part.id, null)).toBeNull();
  expect(savedObjects.every((object) => object.visible)).toBe(true);
  expect(other.visible).toBe(true);
  expect(previewRoot.children).toHaveLength(0);
});

it.each(["3d", "plan"] as const)("ray-picks the actual posed leaf in %s and skips its saved-only footprint", (mode) => {
  const { viewer, savedObjects, previewRoot, camera, selected } = rayViewerStub();
  (viewer as unknown as { mode: "3d" | "plan" }).mode = mode;

  let savedLeafPoint: { x: number; y: number } | null = null;
  for (let xMm = 0; xMm <= 2400 && !savedLeafPoint; xMm += 40) {
    for (let yMm = -80; yMm <= 80 && !savedLeafPoint; yMm += 10) {
      const point = screenAt(camera, xMm, yMm);
      if (viewer.pickNative(point.x, point.y)?.elementId === part.id) savedLeafPoint = point;
    }
  }
  expect(savedLeafPoint).not.toBeNull();

  expect(viewer.setPositionPreview(part.id, { values: { fold_q: 2 / 3 } })).toBeNull();
  expect(savedObjects.every((object) => !object.visible)).toBe(true);
  expect(previewRoot.children).toHaveLength(1);
  expect(previewRoot.children[0]?.visible).toBe(true);
  expect((previewRoot.children[0] as THREE.Mesh).material).toBe(selected);

  // This point is inside the 60° first leaf, but 400 mm north of the saved flat footprint.
  const posedLeaf = screenAt(camera, 208, 400);
  expect(viewer.pickNative(posedLeaf.x, posedLeaf.y)?.elementId).toBe(part.id);

  // A ray that hit a saved leaf before scrubbing must not hit the hidden original now.
  const posedObjects = [...previewRoot.children];
  previewRoot.clear();
  expect(viewer.pickNative(savedLeafPoint!.x, savedLeafPoint!.y)).toBeNull();
  previewRoot.add(...posedObjects);

  viewer.setPositionPreview(part.id, null);
  expect(savedObjects.every((object) => object.visible)).toBe(true);
  expect(previewRoot.children).toHaveLength(0);
});

it("hides the selected mesh using its id index without scanning unrelated native entries", () => {
  const { viewer, savedObjects, previewRoot } = rayViewerStub();
  const entries = savedObjects.map((object) => ({ object, elementId: part.id }));
  Object.assign(viewer, { nativeEntriesByElement: new Map([[part.id, entries]]) });
  (viewer as unknown as { nativeEntries: Iterable<unknown> }).nativeEntries = {
    [Symbol.iterator]() { throw new Error("unrelated native entries were scanned"); },
  };

  expect(viewer.setPositionPreview(part.id, { values: { fold_q: 0.5 } })).toBeNull();
  expect(savedObjects.every((object) => !object.visible)).toBe(true);
  expect(previewRoot.children).toHaveLength(1);
  viewer.setPositionPreview(part.id, null);
  expect(savedObjects.every((object) => object.visible)).toBe(true);
});

it("hides the selected instance slot without scanning unrelated instance owners", () => {
  const { viewer, instance, matrices } = savedAndInstancedLookupViewer();
  const before = new THREE.Matrix4();
  instance.getMatrixAt(1, before);

  expect(viewer.setPositionPreview(part.id, { values: { fold_q: 0.5 } })).toBeNull();
  const hidden = new THREE.Matrix4();
  instance.getMatrixAt(1, hidden);
  expect(hidden.elements).not.toEqual(matrices[1]?.elements);
  const unrelated = [new THREE.Matrix4(), new THREE.Matrix4()];
  instance.getMatrixAt(0, unrelated[0]!);
  instance.getMatrixAt(2, unrelated[1]!);
  expect(unrelated.map((matrix) => matrix.elements)).toEqual([matrices[0]?.elements, matrices[2]?.elements]);

  viewer.setPositionPreview(part.id, null);
  const restored = new THREE.Matrix4();
  instance.getMatrixAt(1, restored);
  expect(restored.elements).toEqual(before.elements);
});

it("rebuilds the selected-id preview index when authored solids redraw", () => {
  const viewer = authoredViewerStub();
  const nativeRoot = (viewer as unknown as { nativeRoot: THREE.Group }).nativeRoot;
  const previewRoot = (viewer as unknown as { positionPreviewRoot: THREE.Group }).positionPreviewRoot;
  viewer.setAuthored(model, model);
  const firstSaved = [...nativeRoot.children];
  expect(firstSaved.length).toBeGreaterThan(0);

  const nextPart = { ...part, version: part.version + 1 };
  const nextModel: ModelState = {
    ...model,
    revision: (Number(model.revision) + 1) as ModelState["revision"],
    elements: { ...model.elements, [part.id]: nextPart },
  };
  viewer.setAuthored(nextModel, nextModel);
  const redrawnSaved = [...nativeRoot.children];
  expect(redrawnSaved.length).toBeGreaterThan(0);
  expect(redrawnSaved.every((object) => !firstSaved.includes(object))).toBe(true);

  (viewer as unknown as { nativeEntries: Iterable<unknown> }).nativeEntries = {
    [Symbol.iterator]() { throw new Error("redrawn native entries were scanned instead of the rebuilt id index"); },
  };
  expect(viewer.setPositionPreview(part.id, { values: { fold_q: 0.5 } })).toBeNull();
  expect(redrawnSaved.every((object) => !object.visible)).toBe(true);
  expect(previewRoot.children).toHaveLength(1);
});

it("shows the full transformed travel envelope in 3D and plan, then removes its meshes", () => {
  const { viewer, travelRoot } = viewerStub();
  const envelope = partClearances(model, part).find((clearance) => clearance.id === "travel.swept");
  if (!envelope) throw new Error("FD-1 travel envelope was not resolved");

  Object.assign(viewer, { mode: "3d" });
  expect(viewer.setTravelGhost(part.id, true)).toBeNull();
  expect(viewer.hasTravelGhost()).toBe(true);
  expect(travelRoot.children).toHaveLength(1);
  const actual = new THREE.Box3().setFromObject(travelRoot);
  const expected = new THREE.Box3();
  for (const corner of envelope.corners) {
    expected.expandByPoint(new THREE.Vector3(...kernelToScene(corner.x, corner.y, envelope.bottomMm)));
    expected.expandByPoint(new THREE.Vector3(...kernelToScene(corner.x, corner.y, envelope.topMm)));
  }
  expect(actual.min.x).toBeCloseTo(expected.min.x, 5);
  expect(actual.min.y).toBeCloseTo(expected.min.y, 5);
  expect(actual.min.z).toBeCloseTo(expected.min.z, 5);
  expect(actual.max.x).toBeCloseTo(expected.max.x, 5);
  expect(actual.max.y).toBeCloseTo(expected.max.y, 5);
  expect(actual.max.z).toBeCloseTo(expected.max.z, 5);

  Object.assign(viewer, { mode: "plan" });
  expect(viewer.hasTravelGhost()).toBe(true);
  const category = elementSolids(part, DEFAULT_ELEVATIONS, model)[0]?.group;
  if (!category) throw new Error("FD-1 had no viewer category");
  viewer.setGroupVisible(category, false);
  expect(viewer.hasTravelGhost()).toBe(true);
  expect(travelRoot.children).toHaveLength(0);
  viewer.setGroupVisible(category, true);
  expect(travelRoot.children).toHaveLength(1);
  expect(viewer.setTravelGhost(part.id, false)).toBeNull();
  expect(viewer.hasTravelGhost()).toBe(false);
  expect(travelRoot.children).toHaveLength(0);
});
