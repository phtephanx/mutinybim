/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, elementsAabb, landImport, planIfcImport, type ModelState } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { exportIfc, readIfcSource } from "../src";

const model: ModelState = { modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const options = { model, referenceId: "ref", sourceKey: "rt" };

function roundTrip(rollDeg: number, rise: number, vertical: "top" | "bottom" | "center", lateral: "left" | "right" | "center") {
  const m = twoLevels("rolled");
  const line = { kind: "line", start: { x: 100, y: 50 }, end: { x: 900, y: 50 } } as const;
  m.ok({ type: "create_element", elementId: "b", kind: "beam", levelId: "L2", placement: line, size: { widthMm: 100, depthMm: 200 } });
  m.ok({ type: "set_element_placement", elementId: "b", placement: {
    ...line, levelId: "L2", startOffsetMm: 100, endOffsetMm: 100 + rise, vertical, lateral, rollDeg,
  } });
  const out = exportIfc({ model: m.head, project: { id: "6c1f0a52-7d3e-4b89-9a60-1e2d3c4b5a69", name: "Rolled beam" }, timeStamp: "2026-12-01T00:00:00" });
  const source = readIfcSource(out.text, { sourceId: "rt", label: "Round trip", disciplines: ["architecture", "structure"] });
  const beam = source.products.find(p => p.entity === "IfcBeam")!;
  return { before: m.head, source, beam };
}

it.each([
  [30, 0, "top", "center"],
  [90, 600, "bottom", "center"],
  [-36.86989765, -600, "center", "left"],
  [-90, 0, "top", "right"],
] as const)("preserves the physical sweep and placement for %i° over %i mm rise", (roll, rise, vertical, lateral) => {
  const { before, source, beam } = roundTrip(roll, rise, vertical, lateral);
  const ext = beam.geometry.extrusions[0]!;
  expect(ext.rectangle).toEqual({ x: 100, y: 200 });
  expect(ext.along.x).toBeCloseTo(800, 5);
  expect(ext.along.z).toBeCloseTo(rise, 5);
  const box = elementsAabb(before, ["b"])!;
  const pts = ext.base.flatMap(q => [q, { x: q.x + ext.along.x, y: q.y + ext.along.y, z: q.z + ext.along.z }]);
  for (const key of ["x", "y", "z"] as const) {
    expect(Math.min(...pts.map(p => p[key]))).toBeCloseTo(box.min[key], 4);
    expect(Math.max(...pts.map(p => p[key]))).toBeCloseTo(box.max[key], 4);
  }
  const back = landImport(model, planIfcImport(source, options).records).model;
  const landed = Object.values(back.elements).find(el => el.kind === "beam");
  expect(landed).toMatchObject({ widthMm: 100, depthMm: 200, placement: {
    start: { x: 100, y: 50 }, end: { x: 900, y: 50 }, startOffsetMm: 100, endOffsetMm: 100 + rise, vertical, lateral, rollDeg: expect.closeTo(roll, 6),
  } });
});

it("keeps an incorrectly declared or cut rectangle linked", () => {
  const { source, beam } = roundTrip(30, 0, "top", "center");
  const ext = beam.geometry.extrusions[0]!;
  for (const invalid of [
    { ...beam, lineRoll: { degrees: 40, lateral: "center" as const } },
    { ...beam, lineRoll: null },
    { ...beam, geometry: { ...beam.geometry, extrusions: [{ ...ext, outerBound: true as const }] } },
    { ...beam, geometry: { ...beam.geometry, extrusions: [{ ...ext, base: ext.base.map((q, i) => i ? q : { ...q, z: q.z + 1 }) }] } },
  ]) {
    const plan = planIfcImport({ ...source, products: source.products.map(p => p === beam ? invalid : p) }, options);
    expect(plan.records.some(el => el.kind === "beam")).toBe(false);
    expect(JSON.stringify(plan.report.classes)).toContain("its rolled placement does not match");
  }
});
