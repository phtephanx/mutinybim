/** @jest-environment node */
import * as THREE from "three";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, type BimElement } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { DEFAULT_ELEVATIONS } from "../src/native-geometry";
import { ModelViewer3D } from "../src/viewer";
import { ViewerPalette } from "../src/viewer-colors";

installFirstPartyAddOns();

it("batches a sloped roof without losing instancing, pick ownership, selection or category visibility", async () => {
  const m = twoLevels("sloped-roof");
  const line = { kind: "line", start: { x: 0, y: 0 }, end: { x: 600, y: 800 } };
  m.ok({ type: "create_element", elementId: "b0", kind: "beam", levelId: "L1", placement: line, size: { widthMm: 80, depthMm: 160 } });
  m.ok({ type: "set_element_placement", elementId: "b0", placement: { ...line, levelId: "L1", vertical: "center", lateral: "center", startOffsetMm: 605, endOffsetMm: 1395 } });
  const beam = m.head.elements.b0;
  if (beam?.kind !== "beam" || beam.placement?.kind !== "line") throw new Error("Missing sloped beam");
  // Just past the instancing threshold, with one level member that must stay instanced.
  const elements: Record<string, BimElement> = { ...m.head.elements };
  for (let i = 1; i <= 4000; i++) {
    const id = asElementId(`b${i}`);
    const x = 2000 * (i % 100), y = 2000 * Math.floor(i / 100);
    const start = { x, y }, end = { x: x + 600, y: y + 800 };
    elements[id] = { ...beam, id, start, end, placement: { ...beam.placement, start, end, endOffsetMm: i === 4000 ? 605 : 1395 } };
  }
  const model = { ...m.head, elements };
  // Real native draws and raycast, without a WebGL context.
  const view = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  const nativeRoot = new THREE.Group(), selectedRoot = new THREE.Group();
  const noop = () => undefined;
  const material = new THREE.MeshStandardMaterial();
  Object.assign(view, {
    nativeRoot, selectedRoot, groupRoot: new THREE.Group(), travelGhostRoot: new THREE.Group(), mode: "3d",
    nativeEntries: [], nativeEntriesByElement: new Map(), instanceSlotsByElement: new Map(), instanceLookup: new Map(),
    material: () => material, palette: new ViewerPalette(), referencePickRoot: new THREE.Group(),
    elevations: DEFAULT_ELEVATIONS, hiddenGroups: new Set(), hiddenElements: new Set(), fragments: { update: noop },
    markPlanFootprintsStale: noop, drawHighlight: noop, drawPlanSymbols: noop, drawCadUnderlays: noop,
    invalidateShadows: noop, refreshOrbitFallback: noop,
  });
  view.setAuthored(model);
  expect(nativeRoot.children).toHaveLength(2);
  expect(nativeRoot.children.filter(child => child instanceof THREE.InstancedMesh)).toHaveLength(1);
  const batch = nativeRoot.children.find(child => !(child instanceof THREE.InstancedMesh))!;
  expect(batch.children).toHaveLength(0);
  const [hit] = new THREE.Raycaster(new THREE.Vector3(2.3, 3, -0.4), new THREE.Vector3(0, -1, 0)).intersectObject(batch);
  expect(hit?.point.y).toBeCloseTo(1.08, 5);
  const pick = view as unknown as { hitElementId(hit: THREE.Intersection): string | null };
  expect(pick.hitElementId(hit!)).toBe("b1");
  await view.selectElement(asElementId("b1"));
  expect(selectedRoot.children).toHaveLength(1);
  const box = await view.selectedBoxMm();
  expect(box?.min.x).toBeCloseTo(1968);
  expect(box?.max.x).toBeCloseTo(2632);
  view.setCategoryView({ props: { hiddenCategories: ["structure"] } });
  view.setAuthored(model);
  expect(nativeRoot.children).toHaveLength(0);
  expect(selectedRoot.children).toHaveLength(0);
});
