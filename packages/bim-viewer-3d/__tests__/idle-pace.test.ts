/**
 * @jest-environment jsdom
 *
 * A 3D view nothing changes used to be drawn sixty times a second, walking
 * every object of the model on the page's only thread. Counts the draws of a
 * minute left alone, and holds every kind of change to being drawn at once.
 */
import * as THREE from "three";
import { IdlePace } from "../src/idle-pace";
import { ModelViewer3D } from "../src/viewer";

const FRAME = 1000 / 60;
const noop = () => undefined;

function idleViewer(over: object = {}) {
  let now = 0;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1);
  const render = jest.fn();
  const pace = new IdlePace(window, () => now);
  const view = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
  Object.assign(view, {
    mode: "3d", visualStyle: "shaded", activeBackend: null, realisticStyle: null, pace, renderDirty: true, referenceMaterialFrames: 0,
    controls: { update: noop, getTarget: noop }, stepWalk: noop, camera: () => camera, size: () => ({ width: 800, height: 600 }),
    origin: { visible: false }, originAxes: {}, cropOutline: { object: { visible: false } }, planarReflectionController: { activePlaneCount: () => 0 },
    lastRenderedCamPos: camera.position.clone(), lastRenderedCamQuat: camera.quaternion.clone(), lastRenderedZoom: camera.zoom,
    toneNewReferenceMaterials: noop, fpsWindow: [], frameCount: 0, options: {}, renderer: { render, info: { reset: noop } }, ...over,
  });
  const run = (ms: number) => {
    render.mockClear();
    const frames = Math.round(ms / FRAME);
    for (let i = 0; i < frames; i += 1) {
      now += FRAME;
      (view as unknown as { tick(): void }).tick();
    }
    return { drawn: render.mock.calls.length, frames };
  };
  return { view, camera, pace, run };
}

test("a view left alone for a minute is drawn a few times a second, never less", () => {
  const { run, pace } = idleViewer();
  expect(run(1_900)).toEqual({ drawn: 114, frames: 114 });
  run(500);
  const { drawn, frames } = run(60_000);
  expect(frames).toBe(3600);
  expect(drawn).toBeGreaterThanOrEqual(60_000 / 250 - 20);
  expect(drawn).toBeLessThanOrEqual(60_000 / 250);
  // Something changed without a word about it: it is on screen within a quarter of a second.
  expect(run(260).drawn).toBe(1);
  pace.dispose();
});

test("where one drawing is slow, an untouched view leaves the page most of its time", () => {
  let now = 0;
  const pace = new IdlePace(window, () => now);
  const spent = (ms: number, drawMs: number) => {
    let drawing = 0;
    for (const end = now + ms; now < end;) {
      if (!pace.draws(false)) { now += FRAME; continue; }
      now += drawMs;
      drawing += drawMs;
      pace.drew();
    }
    return drawing / ms;
  };
  pace.wake();
  spent(2_000, 400);
  expect(spent(60_000, 400)).toBeLessThan(0.2);
  // A drawing slower still is not put off for ever.
  expect(spent(60_000, 2_000)).toBeGreaterThan(0.3);
  // A hand on the mouse, and every frame counts again.
  document.body.dispatchEvent(new Event("pointermove", { bubbles: true }));
  expect(pace.draws(false)).toBe(true);
  pace.drew();
  expect(pace.draws(false)).toBe(true);
  pace.dispose();
});

test("whatever changes the picture is drawn in the next frame, and every frame for a while after", () => {
  const { view, camera, run, pace } = idleViewer();
  const changes: Record<string, () => void> = {
    "a redraw asked for": () => Object.assign(view, { renderDirty: true }),
    "the camera moved": () => camera.position.set(camera.position.x + 1, 0, 0),
    "the camera turned": () => camera.rotateY(0.1),
    "a zoom without a move": () => { camera.zoom *= 1.1; },
    "a pointer anywhere on the page": () => document.body.dispatchEvent(new Event("pointermove", { bubbles: true })),
    "a key": () => document.body.dispatchEvent(new Event("keydown", { bubbles: true })),
    "the wheel": () => document.body.dispatchEvent(new Event("wheel", { bubbles: true })),
  };
  for (const [what, change] of Object.entries(changes)) {
    run(5_000);
    // Just after an idle draw, when the next one is furthest away.
    while (run(FRAME).drawn === 0);
    expect([what, run(FRAME).drawn]).toEqual([what, 0]);
    change();
    expect([what, run(FRAME).drawn]).toEqual([what, 1]);
    expect([what, run(1_500)]).toEqual([what, { drawn: 90, frames: 90 }]);
  }
  pace.dispose();
});

test("walking, a realistic picture getting better and a link being toned are never slowed", () => {
  const render = jest.fn(() => true);
  const walking = idleViewer({ gameWalkOn: true, gameWalk: { step: () => false } });
  const realistic = idleViewer({ visualStyle: "realistic", realisticStyle: {}, activeBackend: { render } });
  Object.assign(realistic.view, { renderer: { render: noop, info: { reset: noop }, getPixelRatio: () => 1 } });
  const toning = idleViewer({ referenceMaterialFrames: 1000 });
  expect(walking.run(6_000)).toEqual({ drawn: 360, frames: 360 });
  expect(toning.run(6_000)).toEqual({ drawn: 360, frames: 360 });
  realistic.run(6_000);
  expect(render).toHaveBeenCalledTimes(360);
  for (const { pace } of [walking, realistic, toning]) pace.dispose();
});

test("a view that is gone listens to nothing", () => {
  const { run, pace } = idleViewer();
  run(5_000);
  pace.dispose();
  while (run(FRAME).drawn === 0);
  document.body.dispatchEvent(new Event("pointermove", { bubbles: true }));
  expect(run(FRAME).drawn).toBe(0);
});
