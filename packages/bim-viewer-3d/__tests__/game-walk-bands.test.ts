/** @jest-environment jsdom */
import * as THREE from "three";
import {
  bandedHorizontalResolver,
  GameWalkController,
  resolveHorizontalSlide,
  type HorizontalResolver,
} from "../src/game-walk";

const footY = 3;
const eye = new THREE.Vector3(0, footY + 1.65, 0);
const forward = new THREE.Vector3(0, 0, -2);
const radius = 0.32;
const low = bandedHorizontalResolver({ bands: [50, 250, 450], maxStepMm: 13 });

// Front face 1 m ahead, on a raised storey. Dimensions in mm above the floor.
function obstacle(top: number, bottom = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, (top - bottom) / 1000, 0.1));
  mesh.position.set(0, footY + (top + bottom) / 2000, -1.05);
  return mesh;
}

function ramp(grade: number) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 8));
  mesh.rotation.x = Math.atan(grade) - Math.PI / 2;
  mesh.position.y = footY;
  return mesh;
}

describe("foot-relative horizontal collision (#1508)", () => {
  it("climbs a 1:12 ramp but still stops at a steep face or a riser behind it", () => {
    const move = new THREE.Vector3(0, 0, -0.05);
    const slope = ramp(1 / 12);
    expect(low(eye, move, [slope], radius, undefined, footY)).toEqual(move);
    expect(low(eye, move, [ramp(2)], radius, undefined, footY).z).toBeCloseTo(0);
    const riser = obstacle(165);
    riser.position.z = -0.4;
    expect(low(eye, move, [slope, riser], radius, undefined, footY).z).toBeCloseTo(-0.029, 5);
    // Standing probes at the same height retain their original wall response.
    const origin = eye.clone();
    origin.y = footY + 0.013001;
    expect(resolveHorizontalSlide(origin, move, [slope], radius).z).toBeCloseTo(0);
  });

  it("uses the instance transform to distinguish a ramp from a wall", () => {
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(4, 8), new THREE.MeshBasicMaterial(), 1);
    const slope = ramp(1 / 12);
    slope.updateMatrix();
    mesh.setMatrixAt(0, slope.matrix);
    const move = new THREE.Vector3(0, 0, -0.05);
    expect(low(eye, move, [mesh], radius, undefined, footY)).toEqual(move);
  });

  it.each([
    { fps: 60, sprint: false, minTravel: 1.3 },
    { fps: 20, sprint: false, minTravel: 1.3 },
    { fps: 30, sprint: true, minTravel: 2.8 },
  ])("keeps the indexed foot on the ramp as the camera eases uphill at $fps fps (sprint $sprint)", ({ fps, sprint, minTravel }) => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.copy(eye);
    const scene = [ramp(1 / 12)];
    const controller = new GameWalkController({ resolveHorizontal: low, maxStepUpM: 0.013 });
    controller.start(camera, null, () => scene);
    try {
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
      if (sprint) window.dispatchEvent(new KeyboardEvent("keydown", { code: "ShiftLeft" }));
      for (let i = 0; i < fps / 2; i++) controller.step(1 / fps);
      expect(camera.position.z).toBeLessThan(-minTravel);
      expect(camera.position.y).toBeLessThan(eye.y - camera.position.z / 12);
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW" }));
      if (sprint) window.dispatchEvent(new KeyboardEvent("keyup", { code: "ShiftLeft" }));
      for (let i = 0; i < fps; i++) controller.step(1 / fps);
      expect(camera.position.y).toBeCloseTo(eye.y - camera.position.z / 12, 4);
    } finally {
      controller.stop();
    }
  });

  it("bounds ground sampling even for very short intervals", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.copy(eye);
    const resolve = Object.assign(jest.fn(low), { supportIntervalM: 0.001 });
    const controller = new GameWalkController({ resolveHorizontal: resolve, maxStepUpM: 0.013 });
    controller.start(camera, null, () => []);
    try {
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
      controller.step(0.1);
      expect(resolve).toHaveBeenCalledTimes(8);
      expect(camera.position.z).toBeLessThan(-0.25);
    } finally {
      controller.stop();
    }
  });

  it.each([15, 165, 450])("stops short of a %i mm obstacle missed by standing probes", top => {
    const scene = [obstacle(top)];
    expect(resolveHorizontalSlide(eye, forward, scene, radius)).toEqual(forward);
    expect(low(eye, forward, scene, radius, undefined, footY).z).toBeCloseTo(-0.679, 5);
  });

  it("passes exactly the limit and catches the next mm below the first body band", () => {
    const resolve = bandedHorizontalResolver({ bands: [5, 50], maxStepMm: 13 });
    expect(resolve(eye, forward, [obstacle(13)], radius, undefined, footY)).toEqual(forward);
    expect(resolve(eye, forward, [obstacle(14)], radius, undefined, footY).z).toBeCloseTo(-0.679, 5);
  });

  it("catches a suspended tabletop only when sampled at that height", () => {
    const scene = [obstacle(760, 720)];
    const tall = bandedHorizontalResolver({ bands: [50, 450, 740], maxStepMm: 13 });
    expect(low(eye, forward, scene, radius, undefined, footY)).toEqual(forward);
    expect(tall(eye, forward, scene, radius, undefined, footY).z).toBeCloseTo(-0.679, 5);
  });

  it("uses the same low probes on the secondary slide into a corner", () => {
    const side = obstacle(165);
    side.rotation.y = Math.PI / 2;
    side.position.set(1.45, side.position.y, 0);
    const delta = new THREE.Vector3(2, 0, -2);
    const slide = low(eye, delta, [obstacle(165)], radius, undefined, footY);
    const corner = low(eye, delta, [obstacle(165), side], radius, undefined, footY);
    expect(slide.x).toBeCloseTo(2);
    expect(corner.x).toBeCloseTo(1.079, 5);
    expect(corner.z).toBeCloseTo(slide.z);
  });

  it("does not lift a low camera when crouching", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 0.6, 0);
    const controller = new GameWalkController({ eyeHeightM: 0.6, resolveHorizontal: low });
    controller.start(camera, null, () => []);
    try {
      controller.setCrouch(true);
      controller.step(1 / 60);
      expect(camera.position.y).toBeCloseTo(0.6, 6);
    } finally {
      controller.stop();
    }
  });

  it("rejects invalid profile heights before walking", () => {
    expect(() => bandedHorizontalResolver({ bands: [NaN], maxStepMm: 13 })).toThrow(RangeError);
    expect(() => bandedHorizontalResolver({ bands: [50], maxStepMm: -1 })).toThrow(RangeError);
  });
});

function walk(top: number, resolveHorizontal?: HorizontalResolver, fps = 60) {
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(eye);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 8));
  floor.position.y = footY - 0.1;
  const scene = [floor, obstacle(top)];
  const controller = new GameWalkController({ resolveHorizontal, maxStepUpM: 0.013 });
  controller.start(camera, null, () => scene);
  try {
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
    controller.setCrouch(true);
    for (let i = 0; i < fps / 2; i++) controller.step(1 / fps);
    return camera.position.z;
  } finally {
    controller.stop();
  }
}

it("passes the indexed scene and foot level through the controller while crouching", () => {
  const resolve: HorizontalResolver = (origin, delta, colliders, r, index, y) => {
    expect(index?.size()).toBe(2);
    expect(y).toBeCloseTo(footY);
    return low(origin, delta, colliders, r, index, y);
  };
  expect(walk(15, resolve)).toBeCloseTo(-0.679, 5);
  expect(walk(13, low)).toBeLessThan(-1.1);
  expect(walk(15)).toBeLessThan(-1.1);
});

it("keeps the inclusive 13 mm curb limit during multi-sweep frames", () => {
  expect(walk(13, low, 20)).toBeLessThan(-1.1);
  expect(walk(14, low, 20)).toBeCloseTo(-0.679, 5);
});
