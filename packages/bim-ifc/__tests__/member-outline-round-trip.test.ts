/**
 * @jest-environment node
 *
 * A beam or column with its own section outline (#923) goes out to IFC as that outline swept along it (a beam) or
 * up it (a column), and comes back with the same outline in the same place. A centre-aligned beam comes back
 * top-aligned at the same height, since an outline's line is the top of the section on import.
 *
 * Fails on the old code: the outline wasn't written (the box went out), so it came back a plain rectangle.
 */
import { DEFAULT_SETTINGS, asRevision, beamSectionMesh, columnSectionPlan, columnVerticalSpan, landImport, uprightSectionMesh, sectionProperties, type Beam, type BimElement, type Column, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc } from "../src";
import { element, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";

const PROJECT = { id: "2b7e3c10-4f1a-4d8e-9b55-0c6f7a8e9d21", name: "Synthetic outlines" };
const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

/** An angle across a beam's line: x to its left, y up, its top at 0, its heel on the line. */
const ANGLE = [{ x: 0, y: 0 }, { x: 0, y: -150 }, { x: 10, y: -150 }, { x: 10, y: -10 }, { x: 100, y: -10 }, { x: 100, y: 0 }];
/** An H in plan, drawn 50 mm off its point. */
const H = [
  { x: -75, y: -130 }, { x: 175, y: -130 }, { x: 175, y: -115 }, { x: 55, y: -115 }, { x: 55, y: 115 }, { x: 175, y: 115 },
  { x: 175, y: 130 }, { x: -75, y: 130 }, { x: -75, y: 115 }, { x: 45, y: 115 }, { x: 45, y: -115 }, { x: -75, y: -115 },
];

function model(): ModelState {
  const m = twoLevels("outline-round-trip");
  m.ok({ type: "create_element", elementId: "top", levelId: "L2", kind: "beam", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 3000 } }, baseOffsetMm: 500, sectionOutline: ANGLE });
  m.ok({ type: "create_element", elementId: "mid", levelId: "L2", kind: "beam", placement: { kind: "line", start: { x: 0, y: 8000 }, end: { x: 6000, y: 8000 } }, sectionOutline: ANGLE });
  const mid = element(m.head, "mid") as Beam;
  if (mid.placement?.kind !== "line") throw new Error("Expected a line");
  m.ok({ type: "set_element_placement", elementId: "mid", placement: { ...mid.placement, startOffsetMm: 300, endOffsetMm: 300, vertical: "center" } });
  m.ok({ type: "create_element", elementId: "col", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 9000, y: 2000 }, rotationDeg: 30 }, size: { heightMm: 3500 }, sectionOutline: H });
  return m.head;
}

function corners(m: ModelState, el: Beam | Column): { x: number; y: number; z: number }[] {
  const levelId = el.placement && "levelId" in el.placement ? el.placement.levelId : undefined;
  const level = levelId ? m.elements[levelId] : undefined;
  const floor = level?.kind === "level" ? level.elevationMm : 0;
  let p: readonly number[] = [];
  if (el.kind === "beam") p = beamSectionMesh(el, floor)?.positionsMm ?? [];
  else {
    const span = columnVerticalSpan(m.elements, el, floor);
    const plan = columnSectionPlan(el);
    p = plan ? (uprightSectionMesh(plan, span.baseZMm, span.topZMm)?.positionsMm ?? []) : [];
  }
  const out: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < p.length; i += 3) out.push({ x: p[i]!, y: p[i + 1]!, z: p[i + 2]! });
  return out;
}

describe("a member's own outline through an IFC round trip", () => {
  const before = model();
  const out = exportIfc({ model: before, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  const back = importIfc(out.text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["architecture", "structure"] });
  const after = landImport(emptyModel(), back.records).model;
  const of = (id: string): BimElement => {
    const guid = out.report.globalIds[id];
    const el = Object.values(after.elements).find((r) => "provenance" in r && r.provenance?.ifcGlobalId === guid);
    if (!el) throw new Error(`${id} didn't come back`);
    return el;
  };

  it.each(["top", "mid", "col"])("%s comes back with the same outline, every corner where it was", (id) => {
    const was = before.elements[id] as Beam | Column;
    const got = of(id) as Beam | Column;
    expect(got.kind).toBe(was.kind);
    expect(sectionProperties(got.sectionOutline!).areaMm2).toBeCloseTo(sectionProperties(was.sectionOutline!).areaMm2, 3);
    const want = corners(before, was);
    const have = corners(after, got);
    expect(want.length).toBeGreaterThan(0);
    expect(want.every((w) => have.some((h) => Math.hypot(h.x - w.x, h.y - w.y, h.z - w.z) <= 1))).toBe(true);
  });

  it("a centre-aligned beam comes back top-aligned at the same height", () => {
    const got = of("mid") as Beam;
    // Level 2 is 4000 up; the centre was 300 above it, so the 150 deep angle's top was 375 above it.
    expect(got.placement).toMatchObject({ vertical: "top" });
    expect(got.placement?.kind === "line" ? got.placement.startOffsetMm + 4000 : NaN).toBeCloseTo(4375, 1);
  });
});
