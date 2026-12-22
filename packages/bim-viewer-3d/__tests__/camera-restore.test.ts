/**
 * @jest-environment jsdom
 */
import * as THREE from "three";
import { makeCameraControls } from "../src/navigation";
import { ViewerPalette } from "../src/viewer-colors";
import { ModelViewer3D } from "../src/viewer";

function element(): HTMLElement {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}) });
  document.body.appendChild(el);
  return el;
}

const perspective = () => new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 5000);

function settle(controls: ReturnType<typeof makeCameraControls>) {
  for (let i = 0; i < 200; i++) controls.update(1 / 30);
}

/** How far a world point lands from the centre of the view, in NDC (0 = dead centre). */
function aimOffset(camera: THREE.PerspectiveCamera, point: THREE.Vector3): number {
  camera.updateMatrixWorld();
  const v = point.clone().project(camera);
  return Math.hypot(v.x, v.y);
}

describe("restoring a camera over a pinned orbit point", () => {
  it("setLookAt alone does not clear the focal offset a pin left behind: the restored view aims off its target", () => {
    const cam = perspective();
    const controls = makeCameraControls(cam, element());
    void controls.setLookAt(40, 30, 40, 0, 0, 0, false);
    settle(controls);
    // A click pinned an orbit point off the centre of the view: camera-controls keeps its
    // screen place with a focal offset (dolly + offset + move, recomputed from the current pose).
    controls.setOrbitPoint(5, 1, -3);
    settle(controls);
    // The restore: the saved camera's eye and target.
    void controls.setLookAt(25, 18, 31, 0, 0, 0, false);
    settle(controls);
    expect(aimOffset(cam, new THREE.Vector3(0, 0, 0))).toBeGreaterThan(0.01);
  });

  it("clearing the offset and re-pinning to the restored target aims the view back at what it looks at", () => {
    const cam = perspective();
    const controls = makeCameraControls(cam, element());
    void controls.setLookAt(40, 30, 40, 0, 0, 0, false);
    settle(controls);
    controls.setOrbitPoint(5, 1, -3);
    settle(controls);
    void controls.setLookAt(25, 18, 31, 0, 0, 0, false);
    settle(controls);
    // What setCamera3d does after its setLookAt: clear the offset and let it apply before
    // re-pinning (setOrbitPoint keeps the point where it sits on screen, so order matters),
    // and the pin follows the restored target.
    controls.setFocalOffset(0, 0, 0, false);
    controls.update(0);
    controls.setOrbitPoint(0, 0, 0);
    controls.update(0);
    settle(controls);
    expect(aimOffset(cam, new THREE.Vector3(0, 0, 0))).toBeLessThan(1e-6);
  });

  it("ModelViewer3D camera3dState -> setCamera3d preserves exact viewing direction after an off-centre pin on the first round trip", async () => {
    const cam = perspective();
    const orthoView = new THREE.OrthographicCamera(-50, 50, 50, -50, -5000, 5000);
    const controls = makeCameraControls(cam, element());
    void controls.setLookAt(40, 30, 40, 0, 0, 0, false);
    settle(controls);
    cam.updateMatrixWorld();
    const beforePos = cam.position.clone();
    const beforeDir = cam.getWorldDirection(new THREE.Vector3());

    // Pin an off-centre orbit point: camera-controls moves controls.target to the pivot and
    // holds the picture still with a focal offset.
    controls.setOrbitPoint(5, 1, -3);
    settle(controls);

    const viewer = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
    Object.assign(viewer, {
      mode: "3d",
      projection: "perspective",
      perspective: cam,
      orthoView,
      controls,
      orbitPointPinned: true,
      fovDirty: false,
      cameraListeners: new Set<() => void>(),
      cameraSettledListeners: new Set<() => void>(),
      fragments: { update: jest.fn(async () => undefined) },
    });

    // Snapshot while the off-centre pin is active, then restore via production setCamera3d.
    const saved = viewer.camera3dState();
    expect(saved).not.toBeNull();
    await viewer.setCamera3d(saved!, false);
    settle(controls);
    cam.updateMatrixWorld();

    expect(cam.position.distanceTo(beforePos)).toBeLessThan(1e-4);
    expect(cam.getWorldDirection(new THREE.Vector3()).angleTo(beforeDir)).toBeLessThan(1e-6);
    expect(aimOffset(cam, new THREE.Vector3(0, 0, 0))).toBeLessThan(1e-6);
  });
});

it("frames a path at its target plane even when an orthographic view started at site scale", async () => {
  const setCamera3d = jest.fn();
  const viewer = { mode: "3d", camera3dState: () => ({ orthoHeightMm: 500000 }), setCamera3d, requestRedraw: jest.fn() };
  const pose = { timeSec: 0, eyeMm: { x: 3000, y: 4000, z: 0 }, targetMm: { x: 0, y: 0, z: 0 }, fovDeg: 90 };
  await ModelViewer3D.prototype.previewCameraPose.call(viewer as unknown as ModelViewer3D, pose);
  expect(setCamera3d.mock.calls[0]?.[0].orthoHeightMm).toBeCloseTo(10000);
  await ModelViewer3D.prototype.previewCameraPose.call(viewer as unknown as ModelViewer3D, { ...pose, fovDeg: 60 });
  expect(setCamera3d.mock.calls[1]?.[0].orthoHeightMm).toBeCloseTo(10000 / Math.sqrt(3));
  expect(viewer.requestRedraw).toHaveBeenCalled();
});

it("reveals an occluded solid without exposing hidden elements or changing selection", () => {
  const viewer = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  const xrayRoot = new THREE.Group(), palette = new ViewerPalette();
  const hiddenElements = new Set<string>(), hiddenGroups = new Set<string>();
  const solid = { shape: "box", group: "structure", size: [0.36, 1.32, 0.36], center: [20, 0.66, 2], yaw: 0 };
  Object.assign(viewer, { xrayRoot, palette, hiddenElements, hiddenGroups, solidsById: new Map([["inner", [solid]]]) });
  viewer.setXrayOverlay("inner");
  const body = xrayRoot.children[0] as THREE.Mesh;
  expect(body.position.toArray()).toEqual(solid.center);
  expect([body, ...body.children].slice(0, 4).map((o) => (o as THREE.Mesh).material)).toEqual([...palette.xray.passes]);
  for (const pass of palette.xray.passes) expect(pass).toMatchObject({ transparent: true, depthTest: false, depthWrite: false });
  expect(palette.selected.passes[2].depthTest).toBe(true);
  hiddenElements.add("inner");
  viewer.setXrayOverlay("inner");
  expect(xrayRoot.children).toHaveLength(0);
  hiddenElements.clear();
  hiddenGroups.add("structure");
  viewer.setXrayOverlay("inner");
  expect(xrayRoot.children).toHaveLength(0);
  hiddenGroups.clear();
  viewer.setXrayOverlay("inner");
  expect(xrayRoot.children).toHaveLength(1);
  viewer.setXrayOverlay(null);
  expect(xrayRoot.children).toHaveLength(0);
  palette.dispose();
});
