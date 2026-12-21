/**
 * @jest-environment node
 *
 * A beam's own outline need not have its top at y = 0. The beam is drawn with the outline's top at the beam's line,
 * and the IFC file must put the section in that same place: an outline drawn from −100 to +50 mm goes out with its
 * top at the line, not 50 mm above it. Export → import → export keeps every corner within 1 mm.
 *
 * Fails on the old code: the export swept the outline as stored, so its top landed 50 mm above the beam's line.
 */
import { DEFAULT_SETTINGS, asRevision, beamSectionMesh, beamSectionPieces, columnSectionPlan, columnVerticalSpan, landImport, uprightSectionMesh, type Beam, type BimElement, type Column, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc } from "../src";
import { element, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";

const PROJECT = { id: "6c1f0e2a-8b3d-4f7a-9e21-5d4c3b2a1f09", name: "Outline datum" };
const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

/** A 200 wide, 150 deep tee whose top is 50 mm above y = 0 (y from −100 to +50). A plain rectangle comes back a plain beam. */
const RAISED = [{ x: -100, y: 50 }, { x: -100, y: 30 }, { x: -10, y: 30 }, { x: -10, y: -100 }, { x: 10, y: -100 }, { x: 10, y: 30 }, { x: 100, y: 30 }, { x: 100, y: 50 }];
/** An angle drawn wholly below y = 0: its top is at −40, and all of it is to the left of its line. */
const SUNK_ANGLE = [{ x: 20, y: -40 }, { x: 20, y: -190 }, { x: 30, y: -190 }, { x: 30, y: -50 }, { x: 120, y: -50 }, { x: 120, y: -40 }];
/** An angle drawn wholly above y = 0 and to the right of its line. */
const HIGH_ANGLE = [{ x: -120, y: 140 }, { x: -120, y: 130 }, { x: -30, y: 130 }, { x: -30, y: -10 }, { x: -20, y: -10 }, { x: -20, y: 140 }];
/** A channel in plan, drawn 80 mm off its point and wholly on one side of it. */
const OFF_CHANNEL = [{ x: 80, y: -100 }, { x: 180, y: -100 }, { x: 180, y: -90 }, { x: 92, y: -90 }, { x: 92, y: 90 }, { x: 180, y: 90 }, { x: 180, y: 100 }, { x: 80, y: 100 }];

function model(): ModelState {
  const m = twoLevels("outline-datum");
  const beam = (id: string, start: { x: number; y: number }, end: { x: number; y: number }, outline: readonly { x: number; y: number }[], baseOffsetMm = 500) =>
    m.ok({ type: "create_element", elementId: id, levelId: "L2", kind: "beam", placement: { kind: "line", start, end }, baseOffsetMm, sectionOutline: outline });
  beam("raised", { x: 0, y: 0 }, { x: 6000, y: 0 }, RAISED);
  beam("diagonal", { x: 0, y: 2000 }, { x: 5000, y: 6000 }, RAISED);
  beam("sunk", { x: 0, y: 9000 }, { x: 6000, y: 9000 }, SUNK_ANGLE);
  beam("high", { x: 0, y: 11000 }, { x: 4000, y: 14000 }, HIGH_ANGLE);
  // A sloping beam with its own outline stays a linked reference on import ("it slopes"), so it isn't round-tripped here.
  for (const [id, vertical, y] of [["centred", "center", 0], ["hung", "bottom", 3000]] as const) {
    beam(id, { x: 8000, y }, { x: 14000, y }, RAISED, 0);
    const el = element(m.head, id) as Beam;
    if (el.placement?.kind !== "line") throw new Error("Expected a line");
    m.ok({ type: "set_element_placement", elementId: id, placement: { ...el.placement, startOffsetMm: id === "centred" ? 300 : 200, endOffsetMm: id === "centred" ? 300 : 200, vertical } });
  }
  m.ok({ type: "create_element", elementId: "col", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 18000, y: 2000 }, rotationDeg: 35 }, size: { heightMm: 3500 }, sectionOutline: OFF_CHANNEL });
  return m.head;
}

const IDS = ["raised", "diagonal", "sunk", "high", "centred", "hung", "col"] as const;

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

function bounds(points: readonly { x: number; y: number; z: number }[]) {
  const axis = (k: "x" | "y" | "z") => [Math.min(...points.map((q) => q[k])), Math.max(...points.map((q) => q[k]))];
  return { x: axis("x"), y: axis("y"), z: axis("z") };
}

function roundTrip(m: ModelState) {
  const out = exportIfc({ model: m, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  const back = importIfc(out.text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["architecture", "structure"] });
  const after = landImport(emptyModel(), back.records).model;
  const of = (id: string): Beam | Column => {
    const guid = out.report.globalIds[id];
    const el = Object.values(after.elements).find((r: BimElement) => "provenance" in r && r.provenance?.ifcGlobalId === guid);
    if (!el || (el.kind !== "beam" && el.kind !== "column")) throw new Error(`${id} didn't come back as a member`);
    return el;
  };
  return { out, after, of };
}

describe("a member outline whose top isn't at y = 0, drawn and exported in the same place", () => {
  const before = model();
  const first = roundTrip(before);
  // Export the imported model again, with the first import's ids, and read it back.
  const second = roundTrip(first.after);
  const secondOf = (id: string) => {
    const guid = first.out.report.globalIds[id];
    const mid = Object.values(first.after.elements).find((r: BimElement) => "provenance" in r && r.provenance?.ifcGlobalId === guid)!;
    return second.of(mid.id);
  };

  it("the raised block is drawn with its top at the beam's line (level 2 at 4000, 500 up)", () => {
    const b = bounds(corners(before, before.elements.raised as Beam));
    expect(b.z[1]).toBeCloseTo(4500, 3);
    expect(b.z[0]).toBeCloseTo(4350, 3);
  });

  it.each(["raised", "diagonal", "sunk", "high", "centred", "hung"])("%s: the clash body is where the beam is drawn", (id) => {
    const el = before.elements[id] as Beam;
    const pieces = beamSectionPieces(el, 4000) ?? [];
    const got = bounds(pieces.flatMap((piece) => [...piece.r0, ...piece.r1]));
    const want = bounds(corners(before, el));
    for (const k of ["x", "y", "z"] as const) for (const i of [0, 1]) expect(got[k][i]).toBeCloseTo(want[k][i]!, 3);
  });

  it.each(IDS)("%s: the IFC file puts every corner where the model draws it", (id) => {
    const want = corners(before, before.elements[id] as Beam | Column);
    const have = corners(first.after, first.of(id));
    expect(want.length).toBeGreaterThan(0);
    const wb = bounds(want);
    const hb = bounds(have);
    for (const k of ["x", "y", "z"] as const) {
      expect(Math.abs(hb[k][0]! - wb[k][0]!)).toBeLessThanOrEqual(1);
      expect(Math.abs(hb[k][1]! - wb[k][1]!)).toBeLessThanOrEqual(1);
    }
    expect(want.every((w) => have.some((h) => Math.hypot(h.x - w.x, h.y - w.y, h.z - w.z) <= 1))).toBe(true);
  });

  it.each(IDS)("%s: export → import → export keeps every corner within 1 mm", (id) => {
    const want = corners(first.after, first.of(id));
    const have = corners(second.after, secondOf(id));
    expect(want.length).toBeGreaterThan(0);
    expect(want.every((w) => have.some((h) => Math.hypot(h.x - w.x, h.y - w.y, h.z - w.z) <= 1))).toBe(true);
    expect(have.every((h) => want.some((w) => Math.hypot(h.x - w.x, h.y - w.y, h.z - w.z) <= 1))).toBe(true);
  });
});
