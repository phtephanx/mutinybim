/**
 * @jest-environment node
 *
 * A beam or column can carry its own cross-section (`sectionOutline`, #923): one closed outline with no holes, in
 * the precast catalogue's convention. The kernel draws it (3D, sections), cuts a column with it in plan, measures it
 * by its area, and keeps the outline's outer box as the member's width and depth for readers that only know a box.
 * A member without one draws and measures exactly as before. Changing its type or resizing it gives it a plain
 * rectangle, and so does choosing a catalogue section for it, on it or on its type; undo brings the outline back. Nonsense outlines are refused in words.
 *
 * Fails on the old code: `create_element` refused `sectionOutline`, and every beam and column was a box.
 */
import { beamSectionMesh, beamSectionPieces, columnSectionPieces, columnSectionPlan, convexSections, extrudeSection, memberSectionOutline, sectionOutlineProblem, sectionProperties, symmetricISectionOutline, type Beam, type Column, type SectionPoint } from "../src";
import { elementSolid } from "../src/drawing/solids";
import { measureElement } from "../src/qto/measure";
import { element, twoLevels, type Log } from "./a13a-fixtures";

/** A W-like I section 200 wide, 300 deep, 10 mm flanges and an 8 mm web, its top at 0, its web 40 mm left of the line. */
const OFF = 40;
const I_SHAPE: SectionPoint[] = [
  { x: OFF - 100, y: 0 }, { x: OFF + 100, y: 0 }, { x: OFF + 100, y: -10 }, { x: OFF + 4, y: -10 }, { x: OFF + 4, y: -290 }, { x: OFF + 100, y: -290 },
  { x: OFF + 100, y: -300 }, { x: OFF - 100, y: -300 }, { x: OFF - 100, y: -290 }, { x: OFF - 4, y: -290 }, { x: OFF - 4, y: -10 }, { x: OFF - 100, y: -10 },
].reverse();
const I_AREA = 2 * 200 * 10 + 8 * 280;
/** An H in plan around a column's point: 250 across x, 260 across y. */
const H_PLAN: SectionPoint[] = [
  { x: -125, y: -130 }, { x: 125, y: -130 }, { x: 125, y: -115 }, { x: 5, y: -115 }, { x: 5, y: 115 }, { x: 125, y: 115 },
  { x: 125, y: 130 }, { x: -125, y: 130 }, { x: -125, y: 115 }, { x: -5, y: 115 }, { x: -5, y: -115 }, { x: -125, y: -115 },
];
const H_AREA = 2 * 250 * 15 + 10 * 230;
const LEN = 6000;
// W12X26 measured in millimetres, without root fillets, translated away from the member's axis.
const W12 = [
  [0, 0], [0, -9.65], [79.50, -9.65], [79.50, -300.23], [0, -300.23], [0, -309.88],
  [164.85, -309.88], [164.85, -300.23], [85.35, -300.23], [85.35, -9.65], [164.85, -9.65], [164.85, 0],
].map(([x, y]) => ({ x: x!, y: y! }));

function members(): Log {
  const m = twoLevels("member-outline");
  m.ok({ type: "create_element", elementId: "b", levelId: "L1", kind: "beam", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: LEN, y: 0 } }, baseOffsetMm: 3000, sectionOutline: I_SHAPE, label: "Custom I" });
  m.ok({ type: "create_element", elementId: "c", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 1000, y: 2000 }, rotationDeg: 30 }, size: { heightMm: 3500 }, sectionOutline: H_PLAN });
  m.ok({ type: "create_element", elementId: "plain", levelId: "L1", kind: "beam", placement: { kind: "line", start: { x: 0, y: 5000 }, end: { x: LEN, y: 5000 } }, size: { widthMm: 200, depthMm: 300 } });
  return m;
}

const beam = (m: Log, id = "b") => element(m.head, id) as Beam;
const column = (m: Log) => element(m.head, "c") as Column;
const volume = (m: Log, id: string) => measureElement(m.head.elements, element(m.head, id))?.values["qto.volume"];

function meshBox(positions: ArrayLike<number>) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, positions[i + k]!);
      hi[k] = Math.max(hi[k]!, positions[i + k]!);
    }
  }
  return { lo, hi };
}

describe("a member's own section outline", () => {
  it("stores the outline with its outer box as the member's width and depth", () => {
    const m = members();
    const b = beam(m);
    expect(b.widthMm).toBe(200);
    expect(b.depthMm).toBe(300);
    expect(b.sectionOutline).toHaveLength(I_SHAPE.length);
    expect(memberSectionOutline(b)).not.toBeNull();
    expect(column(m).size).toEqual({ x: 250, y: 260 });
  });

  it("draws a beam as its outline swept along its line, keeping its place off the line", () => {
    const m = members();
    const solid = elementSolid(m.head, beam(m), 0);
    expect(solid?.mesh).toBeDefined();
    const { lo, hi } = meshBox(solid!.mesh!.positions);
    // The line runs along +x, so the section's left (+x across) is +y; the web is 40 mm to that side.
    expect([lo[0], hi[0]]).toEqual([0, LEN]);
    expect(lo[1]).toBeCloseTo(OFF - 100, 6);
    expect(hi[1]).toBeCloseTo(OFF + 100, 6);
    // Top aligned to the level + 3000.
    expect(hi[2]).toBeCloseTo(3000, 6);
    expect(lo[2]).toBeCloseTo(2700, 6);
    // A swept outline has as many corners at each end as the outline.
    expect(beamSectionMesh(beam(m), 0)!.positionsMm.length / 3).toBe(I_SHAPE.length * 6);
  });

  it("draws and cuts a column as its turned outline", () => {
    const m = members();
    const plan = columnSectionPlan(column(m))!;
    const rad = (30 * Math.PI) / 180;
    const first = H_PLAN.find((q) => q.x === -125 && q.y === -130)!;
    const at = { x: 1000 + first.x * Math.cos(rad) - first.y * Math.sin(rad), y: 2000 + first.x * Math.sin(rad) + first.y * Math.cos(rad) };
    expect(plan.some((q) => Math.hypot(q.x - at.x, q.y - at.y) < 1e-6)).toBe(true);
    const solid = elementSolid(m.head, column(m), 0);
    const { lo, hi } = meshBox(solid!.mesh!.positions);
    expect([lo[2], hi[2]]).toEqual([0, 3500]);
  });

  it("measures by the outline's area, not its box", () => {
    const m = members();
    expect(sectionProperties(I_SHAPE).areaMm2).toBeCloseTo(I_AREA, 6);
    expect(volume(m, "b")).toBeCloseTo((I_AREA * LEN) / 1e9, 9);
    expect(volume(m, "c")).toBeCloseTo((H_AREA * 3500) / 1e9, 9);
  });

  it("leaves a member with no outline exactly as before", () => {
    const m = members();
    const plain = beam(m, "plain");
    expect(plain.sectionOutline).toBeUndefined();
    const solid = elementSolid(m.head, plain, 0);
    expect(solid?.mesh).toBeUndefined();
    expect(solid?.pieces).toHaveLength(1);
    expect(volume(m, "plain")).toBeCloseTo((200 * 300 * LEN) / 1e9, 9);
  });

  it("keeps the box in sync when switching types and clearing an overriding section", () => {
    const m = members();
    const elementIds = ["b", "c"];
    for (const section of ["W14X22", "W8X31"]) {
      m.ok({ type: "create_element_type", typeId: "zz." + section, name: "Framing " + section, forKinds: ["beam", "column"], values: { "struct.section": section } });
    }
    const check = (width: number, depth: number) => {
      expect(beam(m)).toMatchObject({ widthMm: width, depthMm: depth });
      expect(column(m).size).toEqual({ x: width, y: depth });
      expect(beam(m).sectionOutline).toBeUndefined();
      expect(column(m).sectionOutline).toBeUndefined();
    };
    m.ok({ type: "set_element_type", elementIds, typeId: "zz.W14X22" });
    check(127, 348);
    m.ok({ type: "set_element_values", elementIds, values: { "struct.section": "W12X26" } });
    m.ok({ type: "set_element_type", elementIds, typeId: "zz.W8X31" });
    check(164.8, 309.9);
    const clear = m.ok({ type: "set_element_values", elementIds, values: { "struct.section": null } });
    check(203.2, 203.2);
    m.ok({ type: "undo", revision: clear.revision });
    check(164.8, 309.9);
    // Clearing both sections in the same batch should not revive the type's former box.
    m.ok({ type: "set_element_values", elementIds: [...elementIds, "zz.W8X31"], values: { "struct.section": null } });
    check(164.8, 309.9);
  });

  it("draws the box once the member is resized, and undo brings the outline back", () => {
    const m = members();
    m.ok({ type: "create_element_type", typeId: "zz.type.rect", name: "Rect 300x500", forKinds: ["beam"], size: { widthMm: 300, depthMm: 500 } });
    const edit = m.ok({ type: "set_element_type", elementIds: ["b"], typeId: "zz.type.rect" });
    // A new type is a new section: the outline goes, and the beam is its type's rectangle.
    expect(beam(m).sectionOutline).toBeUndefined();
    expect(elementSolid(m.head, beam(m), 0)?.mesh).toBeUndefined();
    m.ok({ type: "undo", revision: edit.revision });
    expect(beam(m).sectionOutline).toHaveLength(I_SHAPE.length);
    expect(elementSolid(m.head, beam(m), 0)?.mesh).toBeDefined();
    // An outline whose box no longer matches the member (resized by any path) is not drawn: the box is.
    const resized: Beam = { ...beam(m), widthMm: 250 };
    expect(memberSectionOutline(resized)).toBeNull();
    expect(elementSolid({ ...m.head, elements: { ...m.head.elements, b: resized } }, resized, 0)?.mesh).toBeUndefined();
  });

  it("gives a steel member its catalogue section when one is chosen for it, and undo brings the outline back", () => {
    const m = twoLevels("member-outline-catalogue");
    const line = { kind: "line", start: { x: 0, y: 0 }, end: { x: LEN, y: 0 } } as const;
    m.ok({ type: "create_element", elementId: "s", levelId: "L1", kind: "beam", classId: "struct.beam_steel", placement: line, baseOffsetMm: 3000, sectionOutline: I_SHAPE });
    // A value that isn't its section (a mark) keeps the outline.
    m.ok({ type: "set_element_values", elementIds: ["s"], values: { mark: "B1" } });
    expect(beam(m, "s").sectionOutline).toHaveLength(I_SHAPE.length);
    const pick = m.ok({ type: "set_element_values", elementIds: ["s"], values: { "struct.section": "W14X22" } });
    expect(beam(m, "s").sectionOutline).toBeUndefined();
    expect(elementSolid(m.head, beam(m, "s"), 0)?.mesh).toBeUndefined();
    m.ok({ type: "undo", revision: pick.revision });
    expect(beam(m, "s").sectionOutline).toHaveLength(I_SHAPE.length);
    expect(memberSectionOutline(beam(m, "s"))).not.toBeNull();
  });

  it("does not give a pierced W profile the catalogue weight of an unpierced member", () => {
    const m = twoLevels("member-outline-web-hole");
    const sectionHole = [{ x: 81, y: -40 }, { x: 84, y: -40 }, { x: 84, y: -100 }, { x: 81, y: -100 }];
    const make = { type: "create_element", elementId: "b", levelId: "L1", kind: "beam", sectionOutline: W12, sectionHole, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: LEN, y: 0 } } };
    expect(m.refused({ ...make, values: { "struct.section": "W12X26" } })).toMatch(/outline does not match/i);
    m.ok(make);
    expect(measureElement(m.head.elements, beam(m))?.values["qto.mass"]).toBeUndefined();
  });

  it("refuses a solid block named for the steel I of the same size before it can yield a catalogue weight", () => {
    const m = twoLevels("member-outline-name");
    const box = [{ x: 0, y: 0 }, { x: 164.85, y: 0 }, { x: 164.85, y: -309.88 }, { x: 0, y: -309.88 }];
    const make = { type: "create_element", elementId: "b", levelId: "L1", kind: "beam", sectionOutline: box, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: LEN, y: 0 } } };
    const values = { "struct.section": "W12X26" };
    m.ok({ type: "create_element_type", typeId: "zz.type.w", name: "Named beam", forKinds: ["beam"], values });
    const prior = m.head;
    for (const extra of [{ classId: "struct.beam_steel", values }, { values }, { label: "w12×26" }, { typeId: "zz.type.w" }]) {
      expect(m.refused({ ...make, ...extra })).toMatch(/outline does not match/i);
    }
    expect(m.refused({ ...make, kind: "column", placement: { kind: "point", position: { x: 0, y: 0 }, rotationDeg: 30 }, size: { heightMm: LEN }, values })).toMatch(/outline does not match/);
    expect(m.head).toBe(prior);
    m.ok({ ...make, label: "Custom bar" });
    expect(measureElement(m.head.elements, beam(m))?.values["qto.mass"]).toBeUndefined();
    expect(volume(m, "b")).toBeCloseTo(164.85 * 309.88 * LEN / 1e9, 9);
  });

  it("gives the members of a type their catalogue section when one is chosen on the type, as on the member", () => {
    const m = twoLevels("member-outline-type-section");
    const line = (y: number) => ({ kind: "line", start: { x: 0, y }, end: { x: LEN, y } }) as const;
    m.ok({ type: "create_element_type", typeId: "zz.type.i", name: "Custom I", forKinds: ["beam"] });
    m.ok({ type: "create_element", elementId: "t", levelId: "L1", kind: "beam", classId: "struct.beam_steel", typeId: "zz.type.i", placement: line(0), baseOffsetMm: 3000, sectionOutline: I_SHAPE });
    // One that names its own section keeps it, and its outline: the type's choice isn't its.
    m.ok({ type: "create_element", elementId: "own", levelId: "L1", kind: "beam", classId: "struct.beam_steel", typeId: "zz.type.i", placement: line(2000), baseOffsetMm: 3000, sectionOutline: W12, values: { "struct.section": "W12X26" } });
    expect(beam(m, "t").sectionOutline).toHaveLength(I_SHAPE.length);
    expect(beam(m, "own").sectionOutline).toHaveLength(W12.length);
    // A value that isn't a section, on the type, keeps the outline.
    m.ok({ type: "set_element_values", elementIds: ["zz.type.i"], values: { mark: "B" } });
    expect(beam(m, "t").sectionOutline).toHaveLength(I_SHAPE.length);
    const pick = m.ok({ type: "set_element_values", elementIds: ["zz.type.i"], values: { "struct.section": "W14X22" } });
    expect(beam(m, "t").sectionOutline).toBeUndefined();
    expect(elementSolid(m.head, beam(m, "t"), 0)?.mesh).toBeUndefined();
    expect(beam(m, "own").sectionOutline).toHaveLength(W12.length);
    expect(m.refused({ type: "set_element_values", elementIds: ["own"], values: { "struct.section": null } })).toMatch(/incompatible section W14X22/);
    expect(beam(m, "own").values?.["struct.section"]).toBe("W12X26");
    m.ok({ type: "undo", revision: pick.revision });
    expect(beam(m, "t").sectionOutline).toHaveLength(I_SHAPE.length);
    expect(memberSectionOutline(beam(m, "t"))).not.toBeNull();
  });

  it("gives any beam or column its catalogue section when one is chosen, plain or unclassed, on it or on its type", () => {
    const m = twoLevels("member-outline-any-class");
    const line = (y: number) => ({ kind: "line", start: { x: 0, y }, end: { x: LEN, y } }) as const;
    m.ok({ type: "create_element_type", typeId: "zz.type.beam", name: "I 200x300", forKinds: ["beam"], size: { widthMm: 200, depthMm: 300 } });
    m.ok({ type: "create_element_type", typeId: "zz.type.col", name: "H 250x260", forKinds: ["column"], size: { widthMm: 250, depthMm: 260 } });
    const beamAt = (id: string, y: number, extra: Record<string, unknown>) =>
      m.ok({ type: "create_element", elementId: id, levelId: "L1", kind: "beam", placement: line(y), baseOffsetMm: 3000, sectionOutline: I_SHAPE, ...extra } as never);
    const columnAt = (id: string, x: number, extra: Record<string, unknown>) =>
      m.ok({ type: "create_element", elementId: id, levelId: "L1", kind: "column", placement: { kind: "point", position: { x, y: 9000 } }, size: { heightMm: 3500 }, sectionOutline: H_PLAN, ...extra } as never);
    beamAt("plain", 0, { classId: "struct.beam" });
    beamAt("bare", 2000, {});
    columnAt("col", 0, {});
    beamAt("plain-t", 4000, { classId: "struct.beam", typeId: "zz.type.beam" });
    beamAt("bare-t", 6000, { typeId: "zz.type.beam" });
    columnAt("col-t", 3000, { typeId: "zz.type.col" });
    const outlined = (id: string) => (element(m.head, id) as Beam | Column).sectionOutline !== undefined;
    expect(["plain", "bare", "col", "plain-t", "bare-t", "col-t"].every(outlined)).toBe(true);
    // On the member: a plain beam, an unclassed beam and an unclassed column.
    const pick = m.ok({ type: "set_element_values", elementIds: ["plain", "bare", "col"], values: { "struct.section": "W14X22" } });
    expect(["plain", "bare", "col"].some(outlined)).toBe(false);
    expect(beam(m, "plain")).toMatchObject({ widthMm: 127, depthMm: 348 });
    expect(element(m.head, "col")).toMatchObject({ size: { x: 127, y: 348 } });
    expect(["plain-t", "bare-t", "col-t"].every(outlined)).toBe(true);
    m.ok({ type: "undo", revision: pick.revision });
    expect(["plain", "bare", "col"].every(outlined)).toBe(true);
    // On their types.
    const typed = m.ok({ type: "set_element_values", elementIds: ["zz.type.beam", "zz.type.col"], values: { "struct.section": "W14X22" } });
    expect(["plain-t", "bare-t", "col-t"].some(outlined)).toBe(false);
    expect(beam(m, "bare-t")).toMatchObject({ widthMm: 127, depthMm: 348 });
    expect(element(m.head, "col-t")).toMatchObject({ size: { x: 127, y: 348 } });
    const again = m.ok({ type: "set_element_values", elementIds: ["zz.type.beam", "zz.type.col"], values: { "struct.section": "W8X31" } });
    expect(beam(m, "bare-t")).toMatchObject({ widthMm: 203.2, depthMm: 203.2 });
    expect(element(m.head, "col-t")).toMatchObject({ size: { x: 203.2, y: 203.2 } });
    m.ok({ type: "undo", revision: again.revision });
    expect(beam(m, "bare-t")).toMatchObject({ widthMm: 127, depthMm: 348 });
    expect(["plain", "bare", "col"].every(outlined)).toBe(true);
    m.ok({ type: "undo", revision: typed.revision });
    expect(["plain-t", "bare-t", "col-t"].every(outlined)).toBe(true);
  });

  it("keeps the outline when the member is moved or lengthened", () => {
    const m = members();
    const b = beam(m);
    const placement = b.placement;
    if (placement?.kind !== "line") throw new Error("Expected a line");
    m.ok({ type: "set_element_placement", elementId: "b", placement: { ...placement, start: { x: 500, y: 300 }, end: { x: 9000, y: 300 } } });
    expect(beam(m).sectionOutline).toEqual(b.sectionOutline);
    expect(volume(m, "b")).toBeCloseTo((I_AREA * 8500) / 1e9, 9);
  });

  it("refuses an outline that crosses itself, has no area, has too many corners or disagrees with its size", () => {
    const m = twoLevels("member-outline-refusals");
    const line = { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } } as const;
    const bow = [{ x: 0, y: 0 }, { x: 100, y: -100 }, { x: 100, y: 0 }, { x: 0, y: -100 }];
    expect(m.refused({ type: "create_element", elementId: "x1", levelId: "L1", kind: "beam", placement: line, sectionOutline: bow })).toMatch(/crosses itself/);
    expect(m.refused({ type: "create_element", elementId: "x2", levelId: "L1", kind: "beam", placement: line, sectionOutline: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }] })).toMatch(/no area/);
    const many = Array.from({ length: 300 }, (_, i) => ({ x: 100 * Math.cos((i * 2 * Math.PI) / 300), y: 100 * Math.sin((i * 2 * Math.PI) / 300) - 100 }));
    expect(m.refused({ type: "create_element", elementId: "x3", levelId: "L1", kind: "beam", placement: line, sectionOutline: many })).toMatch(/256/);
    expect(m.refused({ type: "create_element", elementId: "x4", levelId: "L1", kind: "beam", placement: line, size: { widthMm: 150 }, sectionOutline: I_SHAPE })).toMatch(/The section outline is .+ in width, not the .+ given/);
    expect(m.refused({ type: "create_element", elementId: "x5", levelId: "L1", kind: "wall", placement: line, sectionOutline: I_SHAPE })).toMatch(/Only a beam or a column takes a section outline/);
    expect(sectionOutlineProblem([{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }, { x: 1, y: 1 }])).toMatch(/finite/);
  });

  it("refuses an outline that touches itself: a hole cut in through a slit, or two parts meeting at a corner", () => {
    const m = twoLevels("member-outline-touching");
    const line = { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } } as const;
    // A 200 square with a 100 square hole, reached by a slit that runs down x = 100 both ways.
    const keyhole = [
      { x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: -200 }, { x: 100, y: -200 }, { x: 100, y: -150 }, { x: 150, y: -150 },
      { x: 150, y: -50 }, { x: 50, y: -50 }, { x: 50, y: -150 }, { x: 100, y: -150 }, { x: 100, y: -200 }, { x: 0, y: -200 },
    ];
    // Two squares meeting at one corner.
    const eight = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: -100 }, { x: 200, y: -100 }, { x: 200, y: -200 }, { x: 100, y: -200 }, { x: 100, y: -100 }, { x: 0, y: -100 }];
    // A corner landing on another edge's middle.
    const pinch = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: -100 }, { x: 100, y: 0 }, { x: 0, y: -100 }];
    for (const [id, outline] of [["k", keyhole], ["e", eight], ["p", pinch]] as const) {
      expect(sectionOutlineProblem(outline)).toMatch(/touches itself/);
      expect(m.refused({ type: "create_element", elementId: id, levelId: "L1", kind: "beam", placement: line, sectionOutline: outline })).toMatch(/touches itself/);
    }
    // Shapes that only come near themselves are still fine: a C whose lips nearly close.
    const c = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: -10 }, { x: 10, y: -10 }, { x: 10, y: -90 }, { x: 100, y: -90 }, { x: 100, y: -100 }, { x: 0, y: -100 }];
    expect(sectionOutlineProblem(c)).toBeNull();
  });

  it("never sweeps a body with a cap missing: an outline its caps can't cover draws nothing", () => {
    const eight = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: -100 }, { x: 200, y: -100 }, { x: 200, y: -200 }, { x: 100, y: -200 }, { x: 100, y: -100 }, { x: 0, y: -100 }];
    expect(extrudeSection(eight, { x: 0, y: 0 }, { x: 1000, y: 0 }, 0, 0)).toBeNull();
    // Every edge of a good sweep is shared by exactly two triangles: the body is closed.
    const mesh = extrudeSection(I_SHAPE, { x: 0, y: 0 }, { x: 1000, y: 0 }, 0, 0)!;
    const edges = new Map<string, number>();
    for (let t = 0; t < mesh.indices.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        // By position: a sweep may repeat a corner for its sides and its caps.
        const at = (i: number) => mesh.positionsMm.slice(3 * i, 3 * i + 3).map((v) => v.toFixed(6)).join(",");
        const a = at(mesh.indices[t + k]!);
        const b = at(mesh.indices[t + ((k + 1) % 3)]!);
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    expect([...edges.values()].every((n) => n === 2)).toBe(true);
  });

  it("gives clash checks the outline as convex pieces that fill it once, split once, the same way as a precast tee's", () => {
    const m = members();
    const outline = memberSectionOutline(beam(m))!;
    const sections = convexSections(outline)!;
    // An I splits into its two flanges and its web, not a box over its sides.
    expect(sections).toHaveLength(3);
    const area = (ring: readonly SectionPoint[]) => sectionProperties(ring).areaMm2;
    expect(sections.reduce((sum, ring) => sum + area(ring), 0)).toBeCloseTo(I_AREA, 6);
    expect(convexSections(outline)).toBe(sections);
    const pieces = beamSectionPieces(beam(m), 0)!;
    expect(pieces).toHaveLength(3);
    // The pieces reach the beam's top (3000) and its bottom, and no further.
    const zs = pieces.flatMap((p) => [...p.r0, ...p.r1].map((q) => q.z));
    expect([Math.min(...zs), Math.max(...zs)]).toEqual([2700, 3000]);
    const column = element(m.head, "c") as Column;
    expect(columnSectionPieces(column, 0, 3500)).toHaveLength(3);
    // A section the bands can't fill exactly falls back to its triangles, never a piece short.
    expect(convexSections([{ x: 0, y: 0 }, { x: 1, y: 0 }])).toBeNull();
  });

  it("checks a stored outline once, not on every read: every reader shares one checked copy", () => {
    const m = members();
    const b = beam(m);
    const first = memberSectionOutline(b);
    expect(first).not.toBeNull();
    // The same stored array gives back the very same checked outline (no re-check, no fresh copy).
    expect(memberSectionOutline(b)).toBe(first);
    expect(memberSectionOutline({ ...b })).toBe(first);
    // A new array is checked on its own.
    expect(memberSectionOutline({ ...b, sectionOutline: [...b.sectionOutline!] })).not.toBe(first);
  });

  it("ignores a stored outline that isn't one (written by a broken peer): the member draws its box", () => {
    const m = members();
    const broken = { ...beam(m), sectionOutline: [{ x: 0, y: 0 }, { x: 1, y: 1 }] } as Beam;
    expect(memberSectionOutline(broken)).toBeNull();
    expect(elementSolid({ ...m.head, elements: { ...m.head.elements, b: broken } }, broken, 0)?.pieces).toHaveLength(1);
  });
});

it("forms each I profile from its requested datum without cancelling thin flange dimensions", () => {
  const dims = { widthMm: 139.7, depthMm: 398.78, webMm: 6.35, flangeMm: 8.763 };
  const centered = symmetricISectionOutline(dims)!;
  const top = symmetricISectionOutline({ ...dims, verticalDatum: "top" })!;
  expect(centered).toEqual(symmetricISectionOutline({ ...dims, verticalDatum: "center" }));
  expect(centered[0]!.y).toBe(199.39);
  expect(centered[5]!.y).toBe(-199.39);
  expect(top[0]!.y).toBe(0);
  expect(top[1]!.y).toBe(-dims.flangeMm);
  expect(top[5]!.y).toBe(-dims.depthMm);
  expect(sectionProperties(top).areaMm2).toBeCloseTo(sectionProperties(centered).areaMm2, 8);
});
