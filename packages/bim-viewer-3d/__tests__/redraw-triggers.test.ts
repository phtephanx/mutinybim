/**
 * @jest-environment jsdom
 *
 * An untouched view is drawn seldom, so whatever changes the picture has to
 * ask for a drawing. Every method of the viewer does, except the ones listed
 * as only reading it: a new one is drawn for without anyone remembering to.
 */
import * as THREE from "three";
import { announceCalls, IdlePace } from "../src/idle-pace";
import { ModelViewer3D, READS } from "../src/viewer";

const FRAME = 1000 / 60;
const noop = () => undefined;

function still() {
  let now = 0;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1);
  const render = jest.fn();
  const pace = new IdlePace(undefined, () => now);
  const roots = Object.fromEntries(["ghostRoot", "joinRoot", "markerRoot", "redlineBeforeRoot", "redlineAfterRoot", "highlightRoot", "groupRoot", "xrayRoot"]
    .map(name => [name, new THREE.Group()]));
  const view = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  Object.assign(view, {
    mode: "3d", visualStyle: "shaded", activeBackend: null, realisticStyle: null, pace, renderDirty: false, referenceMaterialFrames: 0,
    controls: { update: noop, getTarget: noop }, stepWalk: noop, camera: () => camera, size: () => ({ width: 800, height: 600 }),
    origin: { visible: false, position: new THREE.Vector3() }, originAxes: {}, cropOutline: { object: { visible: false } }, planarReflectionController: { activePlaneCount: () => 0 },
    lastRenderedCamPos: camera.position.clone(), lastRenderedCamQuat: camera.quaternion.clone(), lastRenderedZoom: camera.zoom,
    toneNewReferenceMaterials: noop, fpsWindow: [], frameCount: 0, options: {}, renderer: { render, info: { reset: noop } },
    ...roots, markers: new Map(), references: new Map(), selected: null, isolatedLevel: null, groupIds: null, highlightIds: null, xrayId: null,
    sessionHiddenReferences: new Set(), referenceTones: new Map(), selectedPlacement: null, drawOverlay: noop, drawHighlight: noop,
    palette: { provisional: new THREE.MeshBasicMaterial(), edge: new THREE.LineBasicMaterial() },
  });
  const frame = () => {
    render.mockClear();
    now += FRAME;
    (view as unknown as { tick(): void }).tick();
    return render.mock.calls.length;
  };
  /** Left alone until it rests, and just drawn: the next drawing nobody asks for is a quarter of a second away. */
  const rest = () => {
    for (let i = 0; i < 200; i += 1) frame();
    while (frame() === 0);
    expect(frame()).toBe(0);
  };
  return { view, frame, rest };
}

test("every method of the viewer asks for a drawing, unless it is listed as only reading", () => {
  const methods = Object.entries(Object.getOwnPropertyDescriptors(ModelViewer3D.prototype))
    .filter(([name, d]) => name !== "constructor" && typeof d.value === "function").map(([name]) => name);
  expect([...READS].filter(name => !methods.includes(name))).toEqual([]);
  // A name that says it changes something is never on the list.
  expect([...READS].filter(name => /^(set|add|remove|show|hide|clear|draw|apply|frame|select|reset|isolate|dismiss|teleport|drop)[A-Z]/.test(name))).toEqual([]);
  for (const name of ["setAuthored", "setMarkers", "setReferenceVisible", "setReferenceTone", "setGhost", "setHighlight", "setGroupSelection", "setFocusIsolation",
    "setRouteJoin", "setCropBox", "setScalarHeatmap", "setColors", "setSun", "setPlanCut", "addReference", "removeReference", "select", "captureStill", "resize"]) {
    expect(methods).toContain(name);
    expect(READS.has(name)).toBe(false);
  }
});

test("changes nobody touched the page for are drawn in the next frame", () => {
  const { view, frame, rest } = still();
  const changes: Record<string, () => unknown> = {
    "a hover from another panel": () => view.setHighlight(new Set(["p"])),
    "a selection made elsewhere": () => view.setGroupSelection(new Set(["p"])),
    "a hidden link": () => view.setReferenceVisible("ref", false),
    "a compared side": () => view.setRedlineComparisonSide("before"),
    "a cleared preview": () => view.setGhost(null),
    "a cleared join": () => view.setRouteJoin(null, null),
    "something drawn into the scene from outside": () => view.requestRedraw(),
  };
  for (const [what, change] of Object.entries(changes)) {
    rest();
    change();
    expect([what, frame()]).toEqual([what, 1]);
  }
  rest();
  // Reading does not wake it.
  view.getMode();
  view.hasReference("ref");
  expect(frame()).toBe(0);
});

test("a change that takes a while is drawn when it starts and again when it is done, also when it fails", async () => {
  let finish = noop as () => void, fail = noop as () => void;
  class Slow {
    load() { return new Promise<string>(resolve => { finish = () => resolve("loaded"); }); }
    broken() { return new Promise<string>((_resolve, reject) => { fail = () => reject(new Error("no")); }); }
    read() { return 1; }
  }
  const changed = jest.fn();
  announceCalls(Slow, new Set(["read"]), changed);
  const slow = new Slow();
  const loading = slow.load();
  expect(changed).toHaveBeenCalledTimes(1);
  finish();
  await expect(loading).resolves.toBe("loaded");
  expect(changed).toHaveBeenCalledTimes(2);
  const failing = slow.broken();
  fail();
  await expect(failing).rejects.toThrow("no");
  expect(changed).toHaveBeenCalledTimes(4);
  expect(slow.read()).toBe(1);
  expect(changed).toHaveBeenCalledTimes(4);
});
