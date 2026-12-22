/**
 * @jest-environment node
 *
 * A beam or column can carry a void (`sectionHole`) inside its own section outline. Created with the outline, it is
 * stored, drawn as a hollow body, cut and clashed as a ring, and measured by its net area. Resizing the member
 * gives it a plain rectangle again, void and all. A void with no outline, or one that isn't strictly inside it,
 * is refused in words.
 *
 * Fails on the old code: `create_element` had no `sectionHole`, and every section was solid.
 */
import { beamSectionMesh, beamSectionPieces, columnSectionHolePlan, columnSectionPieces, columnSectionPlan, hollowRectangleSection, memberSectionAreaMm2, uprightSectionMesh } from "../src/elements/member-section";
import type { Beam, Column, SectionPoint } from "../src/types";
import { elementSolid } from "../src/drawing/solids";
import { measureElement } from "../src/qto/measure";
import { element, twoLevels, type Log } from "./a13a-fixtures";

/** 200 wide, 100 deep, its top at 0, centred on the line; the void is 160 x 60, 20 from every face but the top (20) and bottom (20). */
const OUTER: SectionPoint[] = [{ x: -100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: -100 }, { x: -100, y: -100 }];
const HOLE: SectionPoint[] = [{ x: -80, y: -20 }, { x: 80, y: -20 }, { x: 80, y: -80 }, { x: -80, y: -80 }];
const NET = 200 * 100 - 160 * 60;
/** The same shape around a column's point, 200 by 100 in plan. */
const C_OUTER: SectionPoint[] = [{ x: -100, y: -50 }, { x: 100, y: -50 }, { x: 100, y: 50 }, { x: -100, y: 50 }];
const C_HOLE: SectionPoint[] = [{ x: -80, y: -30 }, { x: 80, y: -30 }, { x: 80, y: 30 }, { x: -80, y: 30 }];
const LEN = 6000;
const HEIGHT = 3000;

function members(rotationDeg = 0): Log {
  const m = twoLevels("member-hole");
  m.ok({ type: "create_element", elementId: "b", levelId: "L1", kind: "beam", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: LEN, y: 0 } }, baseOffsetMm: 3000, sectionOutline: OUTER, sectionHole: HOLE });
  m.ok({ type: "create_element", elementId: "c", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 1000, y: 2000 }, rotationDeg }, size: { heightMm: HEIGHT }, sectionOutline: C_OUTER, sectionHole: C_HOLE });
  m.ok({ type: "create_element", elementId: "solid", levelId: "L1", kind: "beam", placement: { kind: "line", start: { x: 0, y: 5000 }, end: { x: LEN, y: 5000 } }, baseOffsetMm: 3000, sectionOutline: OUTER });
  return m;
}
const beam = (m: Log, id = "b") => element(m.head, id) as Beam;
const column = (m: Log) => element(m.head, "c") as Column;
const volume = (m: Log, id: string) => measureElement(m.head.elements, element(m.head, id))?.values["qto.volume"];

/** The volume a closed triangle mesh encloses (divergence theorem), mm^3. */
function meshVolume(positions: ArrayLike<number>, indices: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!].map((k) => [positions[3 * k]!, positions[3 * k + 1]!, positions[3 * k + 2]!]) as [number[], number[], number[]];
    v += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
  }
  return v;
}

describe("a member section with a void", () => {
  it("stores the void with the outline, counterclockwise, beside the box it keeps", () => {
    const m = members();
    expect(beam(m).sectionHole).toHaveLength(4);
    expect(beam(m).widthMm).toBe(200);
    expect(column(m).sectionHole).toHaveLength(4);
    expect(column(m).size).toEqual({ x: 200, y: 100 });
    expect(beam(m, "solid").sectionHole).toBeUndefined();
  });

  it("keeps a 5¼-inch bore when the converted faces land half a grid step from zero", () => {
    const m = twoLevels("half-step-bore");
    const tube = hollowRectangleSection({ widthMm: 6 * 25.4, depthMm: 6 * 25.4, wallMm: 0.375 * 25.4 })!;
    m.ok({ type: "create_element", elementId: "c", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { heightMm: HEIGHT }, sectionOutline: tube.outline, sectionHole: tube.sectionHole });
    const hole = column(m).sectionHole!;
    for (const axis of ["x", "y"] as const) {
      const coordinates = hole.map((p) => p[axis]);
      expect(Math.max(...coordinates) - Math.min(...coordinates)).toBeCloseTo(5.25 * 25.4, 8);
    }
    expect(memberSectionAreaMm2(column(m))).toBeCloseTo(tube.areaMm2, 8);
  });

  it("measures the net area, not the outline's", () => {
    const m = members();
    expect(memberSectionAreaMm2(beam(m))).toBeCloseTo(NET, 6);
    expect(memberSectionAreaMm2(column(m))).toBeCloseTo(NET, 6);
    expect(memberSectionAreaMm2(beam(m, "solid"))).toBeCloseTo(20000, 6);
  });

  it("draws a beam hollow: its mesh encloses the net volume, and the solid beam encloses all of it", () => {
    const m = members();
    const hollow = beamSectionMesh(beam(m), 0);
    const solid = beamSectionMesh(beam(m, "solid"), 0);
    expect(hollow).not.toBeNull();
    expect(Math.abs(meshVolume(hollow!.positionsMm, hollow!.indices))).toBeCloseTo(NET * LEN, 0);
    expect(Math.abs(meshVolume(solid!.positionsMm, solid!.indices))).toBeCloseTo(20000 * LEN, 0);
  });

  it("draws a column hollow, turned or not, with the same net volume", () => {
    for (const rot of [0, 30, 90]) {
      const m = members(rot);
      const plan = columnSectionPlan(column(m))!;
      const hole = columnSectionHolePlan(column(m))!;
      const mesh = uprightSectionMesh(plan, 0, HEIGHT, hole)!;
      expect(Math.abs(meshVolume(mesh.positionsMm, mesh.indices))).toBeCloseTo(NET * HEIGHT, 0);
    }
  });

  it("keeps the local section limit independent of the placed column coordinates", () => {
    const original = column(members(37));
    for (const x of [24000, 8500000]) {
      const moved: Column = { ...original, position: { x, y: -x } };
      const mesh = uprightSectionMesh(columnSectionPlan(moved)!, 0, HEIGHT, columnSectionHolePlan(moved))!;
      // The independent volume check also uses a nearby origin.
      const local = mesh.positionsMm.map((n, i) => i % 3 === 0 ? n - x : i % 3 === 1 ? n + x : n);
      expect(meshVolume(local, mesh.indices)).toBeCloseTo(NET * HEIGHT, 0);
    }
  });

  it("turns a column's void with it, about the same point", () => {
    const m = members(90);
    const hole = columnSectionHolePlan(column(m))!;
    // A quarter turn swaps the void's 160 x 60 to 60 x 160 around (1000, 2000).
    const xs = hole.map((q) => q.x);
    const ys = hole.map((q) => q.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(60, 6);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(160, 6);
    expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(1000, 6);
  });

  it("clashes as a ring: the start caps add up to the net area, and none covers the void's middle", () => {
    const m = members();
    const shoelace = (ring: readonly { x: number; y: number }[]) => Math.abs(ring.reduce((sum, q, i) => { const n = ring[(i + 1) % ring.length]!; return sum + (q.x * n.y - n.x * q.y); }, 0)) / 2;
    const pieces = beamSectionPieces(beam(m), 0)!;
    expect(pieces.length).toBeGreaterThan(1);
    // The beam runs along x, so a start cap lies in the y-z plane: take (y, z) as its plan.
    const caps = pieces.map((piece) => shoelace(piece.r0.map((q) => ({ x: q.y, y: q.z }))));
    expect(caps.reduce((a, b) => a + b, 0)).toBeCloseTo(NET, 3);
    const colPieces = columnSectionPieces(column(m), 0, HEIGHT)!;
    expect(colPieces.length).toBeGreaterThan(1);
    // A column's start cap is its plan section at the base; with it unturned the void's middle is its position.
    const colCaps = colPieces.map((piece) => shoelace(piece.r0.map((q) => ({ x: q.x, y: q.y }))));
    expect(colCaps.reduce((a, b) => a + b, 0)).toBeCloseTo(NET, 3);
    const centre = { x: 1000, y: 2000 };
    const holds = (ring: readonly { x: number; y: number }[]) => ring.some((q, i) => { const n = ring[(i + 1) % ring.length]!; return (q.y > centre.y) !== (n.y > centre.y) && centre.x < q.x + ((centre.y - q.y) / (n.y - q.y)) * (n.x - q.x); }) && ring.filter((q, i) => { const n = ring[(i + 1) % ring.length]!; return (q.y > centre.y) !== (n.y > centre.y) && centre.x < q.x + ((centre.y - q.y) / (n.y - q.y)) * (n.x - q.x); }).length % 2 === 1;
    expect(colPieces.some((piece) => holds(piece.r0.map((q) => ({ x: q.x, y: q.y }))))).toBe(false);
  });

  it("keeps the hollow solid for drawings and quantities", () => {
    const m = members();
    expect(elementSolid(m.head, beam(m), 0)?.mesh).toBeDefined();
    expect(volume(m, "b")).toBeCloseTo((NET * LEN) / 1e9, 6);
    expect(volume(m, "solid")).toBeCloseTo((20000 * LEN) / 1e9, 6);
  });

  it("survives a save and reopen", () => {
    const m = members();
    const reopened = JSON.parse(JSON.stringify(m.head.elements)) as typeof m.head.elements;
    expect((reopened["b"] as Beam).sectionHole).toEqual(beam(m).sectionHole);
    expect((reopened["c"] as Column).sectionHole).toEqual(column(m).sectionHole);
  });

  it("gives a member a plain rectangle when its type changes, void and all, and undo brings both back", () => {
    const m = members();
    m.ok({ type: "create_element_type", typeId: "zz.type.rect", name: "Rect 300x500", forKinds: ["beam"], size: { widthMm: 300, depthMm: 500 } });
    const edit = m.ok({ type: "set_element_type", elementIds: ["b"], typeId: "zz.type.rect" });
    expect(beam(m).sectionOutline).toBeUndefined();
    expect(beam(m).sectionHole).toBeUndefined();
    expect(memberSectionAreaMm2(beam(m))).toBeNull();
    m.ok({ type: "undo", revision: edit.revision });
    expect(beam(m).sectionOutline).toHaveLength(4);
    expect(beam(m).sectionHole).toHaveLength(4);
  });

  it("does not draw a stale void once the box no longer matches the outline", () => {
    const m = members();
    const resized: Beam = { ...beam(m), widthMm: 250 };
    expect(memberSectionAreaMm2(resized)).toBeNull();
    expect(beamSectionMesh(resized, 0)).toBeNull();
  });

  it("refuses a void without an outline, outside it, crossing it, or on another kind", () => {
    const m = twoLevels("member-hole-refuse");
    const prior = m.head;
    const make = { type: "create_element", elementId: "x", levelId: "L1", kind: "beam", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: LEN, y: 0 } }, baseOffsetMm: 3000 } as const;
    expect(m.refused({ ...make, sectionHole: HOLE })).toMatch(/section outline/i);
    expect(m.refused({ ...make, sectionOutline: OUTER, sectionHole: [{ x: 500, y: -20 }, { x: 600, y: -20 }, { x: 600, y: -80 }, { x: 500, y: -80 }] })).toMatch(/inside/i);
    expect(m.refused({ ...make, sectionOutline: OUTER, sectionHole: [{ x: -80, y: -20 }, { x: 160, y: -20 }, { x: 160, y: -80 }, { x: -80, y: -80 }] })).toMatch(/section void/i);
    expect(m.refused({ ...make, sectionOutline: OUTER, sectionHole: [{ x: -100, y: -20 }, { x: 80, y: -20 }, { x: 80, y: -80 }, { x: -100, y: -80 }] })).toMatch(/must not touch or cross the section's outer boundary/i);
    expect(m.refused({ ...make, kind: "wall", sectionHole: HOLE } as never)).toBeTruthy();
    expect(m.head).toBe(prior);
  });
});
