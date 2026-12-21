/** @jest-environment node */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { fittingBody, fittingMesh, ringPoint, insulationEnvelope, segmentRings, sizeWidth, sizeHeight, type BimElement, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { type Aabb } from "@permitzip/bim-lint";
import { moveFittingEnvelope, moveRunEnvelope } from "../src/move-run-envelope";

function contains(box: Aabb, points: readonly number[], floor: number) {
  for (let i = 0; i + 2 < points.length; i += 3) {
    const x = points[i]!, y = points[i + 1]!, z = points[i + 2]! + floor;
    if (x < box.min.x || x > box.max.x || y < box.min.y || y > box.max.y || z < box.min.z || z > box.max.z)
      throw new Error(`vertex ${x}/${y}/${z} escaped ${JSON.stringify(box)}`);
  }
}

const rec = (o: object) => o as BimElement;
it("covers the diagonal rectangular duct corner outside the nominal +/-100 mm box", () => {
  const el = { id: "slope", kind: "run_segment", domain: "duct", levelId: "ground", start: { x: 0, y: 0, z: 0 },
    end: { x: 1000, y: 1000, z: 1000 }, size: { shape: "rect", width: 200, height: 200 }, links: {} } as RunSegment;
  const model = { elements: { ground: rec({ id: "ground", kind: "level", elevationMm: 615 }), slope: el } } as unknown as Parameters<typeof moveRunEnvelope>[0];
  const box = moveRunEnvelope(model, el)!;
  expect(box.max.y).toBeCloseTo(1111.5355, 2);
  expect(box.max.y).toBeGreaterThan(1100);
  const { start, end } = segmentRings(model.elements, el);
  for (const r of [start, end]) {
    for (const theta of [Math.PI / 4, 3 * Math.PI / 4, 5 * Math.PI / 4, 7 * Math.PI / 4]) {
      const p = ringPoint(r, theta);
      contains(box, [p.x, p.y, p.z], 615);
    }
  }
});

it("contains Showcase fitting-body and insulation meshes, including the storm fitting past its old nominal box", () => {
  const model = createShowcaseDemoModel();
  let bodies = 0, wraps = 0;
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "run_fitting") continue;
    const level = model.elements[el.levelId];
    const body = fittingBody(model.elements, el);
    const mesh = fittingMesh(body);
    if (!mesh.indices.length || level?.kind !== "level") continue;
    const box = moveFittingEnvelope(model, el);
    expect(box).not.toBeNull();
    contains(box!, mesh.positions, level.elevationMm);
    bodies++;
    const tubes = insulationEnvelope(model, el);
    if (!tubes.length) continue;
    contains(box!, fittingMesh({ family: null, tubes, plates: [], faces: {}, takeoffs: {} }).positions, level.elevationMm);
    wraps++;
  }
  expect(bodies).toBeGreaterThan(150);
  expect(wraps).toBeGreaterThan(1);
  const storm = model.elements["storm-rd1-f1"]! as RunFitting;
  const level = model.elements[storm.levelId]!;
  if (level.kind !== "level") throw Error("storm fitting has no level");
  const box = moveFittingEnvelope(model, storm)!;
  const coords = [storm.position, ...storm.ports.map(p => p.position)];
  const pad = 0.5 * Math.max(...storm.ports.map(p => Math.max(sizeWidth(p.size), sizeHeight(p.size))));
  const axes = ["x", "y", "z"] as const;
  const p = fittingMesh(fittingBody(model.elements, storm)).positions;
  const extremes = axes.flatMap((axis, j) => {
    const floor = axis === "z" ? level.elevationMm : 0;
    const values = p.filter((_, i) => i % 3 === j).map(v => v + floor);
    const nominalHi = Math.max(...coords.map(c => c[axis])) + floor + pad;
    const nominalLo = Math.min(...coords.map(c => c[axis])) + floor - pad;
    return [nominalLo - Math.min(...values), Math.max(...values) - nominalHi];
  });
  expect(Math.max(...extremes)).toBeGreaterThan(300);
  contains(box, p, level.elevationMm);
}, 120000);
