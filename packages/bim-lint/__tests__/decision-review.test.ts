/** @jest-environment node */
import { cameraPathSchema, canonicalJson, contentDigestOf, sampleCameraPath } from "@permitzip/bim-kernel";
import { assertDecisionCameraClear, checkDecisionSchema, DEFAULT_LINT_CONFIG, decisionCameraPath, inspectClashDecision, replayDecision, serializeDecisionLog } from "../src";
import { Model, RETURN, SUPPLY } from "./fixtures";

function crossing() {
  const model = new Model();
  const segment = (ids: string[]) => ids.find(id => model.head.elements[id]?.kind === "run_segment")!;
  const subjectId = segment(model.duct("s", SUPPLY, [[0, 20], [40, 20]], 8));
  const obstacleId = segment(model.duct("r", RETURN, [[20, 0], [20, 40]], 8));
  return { model, request: { subjectId, obstacleId, sequence: 0, commandId: "route-return", actor: "reviewer" } };
}

it("replays the native clash on the pinned revision and checks both solids after a move", async () => {
  const { model, request } = crossing();
  const before = model.head;
  const first = await inspectClashDecision(before, request);
  expect(first.decision.revisionHash).toMatch(/^sha512:[a-f0-9]{128}$/);
  for (const algorithm of ["sha256", "sha384", "sha512"] as const) {
    const revisionHash = await contentDigestOf(canonicalJson(before), algorithm);
    const row = { ...first.decision, revisionHash };
    expect((await replayDecision(before, row)).keyframes).toEqual(first.path.keyframes);
    await expect(replayDecision({ ...before, settings: { ...before.settings, tampered: true } } as typeof before, row)).rejects.toThrow(/changed/);
    expect(checkDecisionSchema.safeParse({ ...row, revisionHash: revisionHash.slice(0, -1) }).success).toBe(false);
  }
  expect(first.decision.verdict).toBe("blocked");
  expect(first.decision.focus).toEqual({ kind: "reconstructed", pointMm: { x: 6096, y: 6096, z: 2438.4 } });
  const again = await inspectClashDecision(before, request);
  expect(serializeDecisionLog([first.decision])).toBe(serializeDecisionLog([again.decision]));
  expect(canonicalJson(await replayDecision(before, JSON.parse(serializeDecisionLog([first.decision]))[0]))).toBe(canonicalJson(first.path));
  expect(cameraPathSchema.parse(first.path)).toEqual(again.path);
  model.ok({ type: "move_elements", ids: [request.obstacleId], delta: { x: 8000, y: 0 } });
  const second = await inspectClashDecision(model.head, { ...request, sequence: 1, commandId: "move-return" });
  expect(second.decision.verdict).toBe("clear");
  expect(second.decision.revisionHash).not.toBe(first.decision.revisionHash);
  await expect(replayDecision({ ...model.head, revision: before.revision }, first.decision)).rejects.toThrow(/changed/);
  expect(() => serializeDecisionLog([second.decision, first.decision])).toThrow(/ordered/);
  expect(() => serializeDecisionLog([first.decision, first.decision])).toThrow(/ordered/);
  expect(serializeDecisionLog([first.decision, second.decision])).toContain("separated solids");
});

it("does not guess witnesses, numbers, disabled checks or measured contact", async () => {
  const { model, request } = crossing();
  const inspect = (extra: Partial<typeof request>) => inspectClashDecision(model.head, { ...request, ...extra });
  await expect(inspect({ subjectId: "absent" })).rejects.toThrow(/witness/);
  await expect(inspect({ sequence: NaN })).rejects.toThrow();
  await expect(inspectClashDecision(model.head, { ...request, config: { ...DEFAULT_LINT_CONFIG, disabled_rules: ["clash-hard"] } })).rejects.toThrow(/disabled/);
  const { decision } = await inspect({});
  const focus = { ...decision.focus, pointMm: { x: 0, y: 0, z: 0 } };
  await expect(replayDecision(model.head, { ...decision, focus })).rejects.toThrow(/focus/);
  expect(checkDecisionSchema.safeParse({ ...decision, inputs: { units: "mm" } }).success).toBe(false);
  for (const kind of [undefined, "measured", "sampled"]) {
    expect(checkDecisionSchema.safeParse({ ...decision, focus: { ...decision.focus, kind } }).success).toBe(false);
  }
});

const origin = { x: 400000, y: -85000, z: 2200 };
const bounds = { min: { x: 399000, y: -86000, z: 0 }, max: { x: 401000, y: -84000, z: 3200 } };
it("holds for 0.45 s, orbits 18 degrees, clears the box at every frame and exits in plan", () => {
  const path = decisionCameraPath({ id: "test", focusMm: origin, subject: bounds, obstacle: bounds, solids: [bounds] });
  const eye = (t: number) => sampleCameraPath(path, t).eyeMm;
  const angle = (t: number) => Math.atan2(eye(t).y - origin.y, eye(t).x - origin.x);
  // The incoming spline's endpoint can differ from the constant span by a few floating-point ulps.
  for (let i = 0; i <= 45; i++) {
    for (const k of ["x", "y", "z"] as const) expect(eye(2 + i / 100)[k]).toBeCloseTo(eye(2)[k], 7);
  }
  expect((angle(3.95) - angle(2.45)) * 180 / Math.PI).toBeCloseTo(18, 5);
  const end = path.keyframes.at(-1)!;
  expect(Math.abs(end.eyeMm.y - end.targetMm.y)).toBeLessThan(2);
  for (let f = 0; f <= end.timeSec * path.fps; f++) {
    const p = eye(f / path.fps);
    const gaps = (["x", "y", "z"] as const).map(k => Math.max(bounds.min[k] - p[k], p[k] - bounds.max[k], 0));
    expect(Math.hypot(...gaps)).toBeGreaterThan(250);
  }
  expect(() => assertDecisionCameraClear({ ...path, keyframes: [...path.keyframes].reverse() }, [bounds])).toThrow();
  expect(() => assertDecisionCameraClear(path, [{ min: eye(2), max: eye(2) }])).toThrow(/solid/);
});

it("catches a collision between frames even when both endpoints and the chord clear", () => {
  const keyframes = [-8000, 0, 0, -8000].map((y, i) => ({
    timeSec: i / 30, eyeMm: { x: (i - 1) * 8000, y, z: 0 }, targetMm: origin, fovDeg: 35, easing: "smoothstep" as const,
  }));
  const path = { id: "bend", name: "Bend", fps: 30, loop: false, keyframes };
  const peak = sampleCameraPath(path, 1.5 / 30).eyeMm;
  expect(peak.y).toBeCloseTo(1000);
  expect(() => assertDecisionCameraClear(path, [{ min: peak, max: peak }])).toThrow(/solid/);
  const outside = { ...peak, y: 1251 };
  expect(() => assertDecisionCameraClear(path, [{ min: outside, max: outside }])).not.toThrow();
});

it("keeps the repeated eye as a tangent neighbor without sweeping an instant of zero duration", () => {
  const keyframes = [-6000, 0, 0, 0].map((x, i) => ({
    timeSec: [0, 1, 1, 2][i]!, eyeMm: { x, y: 0, z: 0 }, targetMm: { x: 0, y: 1000, z: 0 }, fovDeg: 35, easing: "smoothstep" as const,
  }));
  const path = cameraPathSchema.parse({ id: "pause", name: "Pause", keyframes });
  for (let i = 0; i <= 60; i++) expect(sampleCameraPath(path, i / 30).eyeMm.x).toBeLessThanOrEqual(0);
  const box = (x: number) => [{ min: { x, y: -10, z: -10 }, max: { x: x + 50, y: 10, z: 10 } }];
  expect(() => assertDecisionCameraClear(path, box(400))).not.toThrow();
  expect(() => assertDecisionCameraClear(path, box(200))).toThrow(/solid/);
  // With positive duration the curve travels 444 mm beyond the identical endpoints.
  const hold = { ...path, keyframes: keyframes.map((k, timeSec) => ({ ...k, timeSec })) };
  expect(() => assertDecisionCameraClear(hold, box(400))).toThrow(/solid/);
});
