/** @jest-environment node */
import * as THREE from "three";
import { ModelViewer3D } from "../src/viewer";

let mockDown = true;
jest.mock("../src/realistic-pipeline", () => {
  if (mockDown) throw new TypeError("Failed to fetch dynamically imported module");
  return { exportThreeSceneToGlb: async () => new Uint8Array([1]) };
});

/** The viewer keeps what it loads and measures. A failure must not be kept, or trying again can never work. */
function viewerWith(own: object): ModelViewer3D {
  const viewer = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  Object.assign(viewer, { realisticModulePromise: null, referencesBoxCache: null, scene: new THREE.Scene(), nativeRoot: new THREE.Group(), ...own });
  return viewer;
}

it("measures the scene again after a linked model could not be measured", async () => {
  const box = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(4, 3, 4));
  const getBoxes = jest.fn().mockRejectedValueOnce("Error: linked model worker failed").mockResolvedValue([box]);
  const viewer = viewerWith({ references: new Map([["r", { model: { object: { visible: true }, getBoxes } }]]) });
  await expect(viewer.sceneBox()).rejects.toBe("Error: linked model worker failed");
  expect((await viewer.sceneBox()).max).toMatchObject({ x: 4, y: 3, z: 4 });
  await viewer.sceneBox();
  expect(getBoxes).toHaveBeenCalledTimes(2);
});

it("exports a GLB after an earlier try could not load the exporter", async () => {
  const viewer = viewerWith({});
  await expect(viewer.exportGlb()).rejects.toThrow("Failed to fetch");
  mockDown = false;
  expect(await viewer.exportGlb()).toEqual(new Uint8Array([1]));
});
