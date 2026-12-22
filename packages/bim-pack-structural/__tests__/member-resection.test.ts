/**
 * @jest-environment node
 *
 * Re-sectioning a column or beam (`struct.section` through
 * `set_element_values`): the member is redrawn from the catalogue in the same
 * edit and keeps its id, placement, mark and phase, so the stored section and
 * the drawn member can't disagree. A section the member can't take is refused
 * in words listing the families it can.
 *
 * Fails on the code before it: a PC24X24 column set to PC24X36 kept its
 * 24 x 24 in. size, and an IT32/20 beam set to IT42/24 kept its 32 x 32 box
 * and its old section name.
 *
 * Hand checks (inches): PC24X36 is 24 wide (x) by 36 deep (y); W8X31 is
 * 8.0 wide by 8.0 deep; IT42/24 is 24 + 2 x 6 = 36 wide by 42 deep;
 * 12DT34 at a 120 in. flange is 120 wide by 34 deep.
 */
import type { Beam, Column } from "@permitzip/bim-kernel";
import { element, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { precastSectionOf, STRUCT_SECTION_PARAMETER } from "../src";

const IN = 25.4;
const FT = 304.8;
/** Stored dimensions are to 0.1 mm. */
const r1 = (mm: number | undefined) => (mm === undefined ? mm : Math.round(mm * 10) / 10);

function frame() {
  const m = twoLevels("member-resection");
  m.ok({ type: "create_phase", phaseId: "ph-new", name: "New" });
  m.ok({ type: "create_element", elementId: "pc1", levelId: "L1", kind: "column", classId: "struct.column_precast", material: "concrete", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 24 * IN, depthMm: 24 * IN }, topLevelId: "L2", values: { "struct.section": "PC24X24", "material.id": "struct.precast_concrete", mark: "C1" } });
  m.ok({ type: "create_element", elementId: "sc1", levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: { x: 30 * FT, y: 0 } }, topLevelId: "L2", values: { "struct.section": "W10X33", mark: "C2" } });
  m.ok({ type: "create_element", elementId: "it1", levelId: "L2", kind: "beam", classId: "struct.beam_precast", label: "IT32/20", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 30 * FT, y: 0 } }, size: { widthMm: 32 * IN, depthMm: 32 * IN }, values: { "struct.section": "IT32/20", mark: "IT-1" } });
  m.ok({ type: "create_element", elementId: "dt1", levelId: "L2", kind: "beam", classId: "struct.beam_precast", label: "12DT30", placement: { kind: "line", start: { x: 6 * FT, y: 0 }, end: { x: 6 * FT, y: 60 * FT } }, size: { widthMm: 120 * IN, depthMm: 30 * IN }, values: { "struct.section": "12DT30", "struct.flange_width": 120 * IN, mark: "DT-1" } });
  m.ok({ type: "set_element_phases", ids: ["pc1", "sc1", "it1", "dt1"], phaseCreated: "ph-new" });
  return m;
}

const refusal = (m: ReturnType<typeof frame>, command: Parameters<ReturnType<typeof frame>["submit"]>[0]) => {
  const head = m.head;
  const r = m.submit(command);
  expect(m.head).toBe(head);
  if (r.ok) throw new Error("expected a refusal");
  return r.message;
};

describe("struct.section redraws the member it is set on", () => {
  it("re-sections a precast column in place, keeping its id, placement, mark and phase", () => {
    const m = frame();
    const before = element(m.head, "pc1") as Column;
    m.ok({ type: "set_element_values", elementIds: ["pc1"], values: { "struct.section": "pc24x36" } });
    const after = element(m.head, "pc1") as Column;
    expect(after.values).toEqual({ ...before.values, "struct.section": "PC24X36" });
    expect(after.size).toEqual({ x: r1(24 * IN), y: r1(36 * IN) });
    expect({ ...after, size: before.size, values: before.values, version: before.version, authoredRev: before.authoredRev }).toEqual(before);
    expect(after.phaseCreated).toBe("ph-new");
    // The body and the takeoff read the same section.
    expect(precastSectionOf(m.head.elements, after)?.id).toBe("PC24X36");
  });

  it("re-sections a steel column and draws its box from the flange width and depth", () => {
    const m = frame();
    m.ok({ type: "set_element_values", elementIds: ["sc1"], values: { "struct.section": "W8X31" } });
    const c = element(m.head, "sc1") as Column;
    expect({ section: c.values?.["struct.section"], size: c.size }).toEqual({ section: "W8X31", size: { x: 203.2, y: 203.2 } });
  });

  it("re-sections a steel column to a rectangular HSS, drawn as its B by Ht box, and refuses a round one", () => {
    const m = frame();
    m.ok({ type: "set_element_values", elementIds: ["sc1"], values: { "struct.section": "hss 10x6x3/8" } });
    const c = element(m.head, "sc1") as Column;
    expect({ section: c.values?.["struct.section"], size: c.size }).toEqual({ section: "HSS10X6X3/8", size: { x: 152.4, y: 254 } });
    expect(refusal(m, { type: "set_element_values", elementIds: ["sc1"], values: { "struct.section": "HSS6.625X0.280" } })).toMatch(/round HSS; a column takes a rectangular or square HSS/);
    expect(refusal(m, { type: "set_element_values", elementIds: ["pc1"], values: { "struct.section": "HSS8X8X1/2" } })).toMatch(/only a steel column takes an HSS section/);
    expect(refusal(m, { type: "set_element_values", elementIds: ["it1"], values: { "struct.section": "HSS8X8X1/2" } })).toMatch(/only a steel column takes an HSS section/);
  });

  it("re-sections a precast beam: its box and its section name follow", () => {
    const m = frame();
    m.ok({ type: "set_element_values", elementIds: ["it1"], values: { "struct.section": "IT42/24" } });
    const b = element(m.head, "it1") as Beam;
    expect({ name: b.sectionName, w: b.widthMm, d: b.depthMm, v: b.values?.["struct.section"], mark: b.values?.["mark"] }).toEqual({ name: "IT42/24", w: r1(36 * IN), d: r1(42 * IN), v: "IT42/24", mark: "IT-1" });
  });

  it("keeps a double tee's flange width, and refuses one on a section that isn't a tee until it is cleared", () => {
    const m = frame();
    m.ok({ type: "set_element_values", elementIds: ["dt1"], values: { "struct.section": "12DT34" } });
    const dt = element(m.head, "dt1") as Beam;
    expect({ w: dt.widthMm, d: dt.depthMm }).toEqual({ w: r1(120 * IN), d: r1(34 * IN) });
    expect(refusal(m, { type: "set_element_values", elementIds: ["dt1"], values: { "struct.section": "IT32/20" } })).toContain("IT32/20 isn't a double tee, so it has no flange width; clear struct.flange_width in the same edit.");
    m.ok({ type: "set_element_values", elementIds: ["dt1"], values: { "struct.section": "IT32/20", "struct.flange_width": null } });
    const it = element(m.head, "dt1") as Beam;
    expect({ w: it.widthMm, d: it.depthMm, name: it.sectionName }).toEqual({ w: r1(32 * IN), d: r1(32 * IN), name: "IT32/20" });
  });

  it("refuses an unknown section in words that list the families a column can take", () => {
    const message = refusal(frame(), { type: "set_element_values", elementIds: ["pc1"], values: { "struct.section": "PC99X99" } });
    expect(message).toContain(`Column pc1 (C1): "PC99X99" isn't a section in the Structural catalogue. A column takes a wide-flange steel section (W8X31,`);
    expect(message).toContain("precast columns (PC18X18, PC20X20, PC24X24, PC24X30, PC24X36, PC30X30)");
  });

  it("refuses a beam section on a column, and a section of the other material for a precast or steel class", () => {
    const m = frame();
    expect(refusal(m, { type: "set_element_values", elementIds: ["pc1"], values: { "struct.section": "12DT30" } })).toContain(`"12DT30" is a precast beam section, not a column section`);
    expect(refusal(m, { type: "set_element_values", elementIds: ["pc1"], values: { "struct.section": "W8X31" } })).toContain("Column pc1 (C1) is a precast concrete column, and W8X31 is a steel section. A precast column takes precast columns (PC18X18");
    expect(refusal(m, { type: "set_element_values", elementIds: ["sc1"], values: { "struct.section": "PC24X24" } })).toContain("Column sc1 (C2) is a steel column, and PC24X24 is a precast concrete section. A steel column takes a wide-flange section (W8X31,");
  });

  it("leaves an element type's section a value: its members read it through, as before", () => {
    const m = frame();
    m.ok({ type: "create_element_type", typeId: "bt", name: "Floor beam", forKinds: ["beam"], values: { "struct.section": "W24x55" } });
    m.ok({ type: "set_element_values", elementIds: ["bt"], values: { "struct.section": "NOT-A-SECTION" } });
    expect((element(m.head, "bt") as { values?: Record<string, unknown> }).values?.["struct.section"]).toBe("NOT-A-SECTION");
  });

  it("names its row for the pack's section parameter", () => {
    expect(STRUCT_SECTION_PARAMETER.key).toBe("struct.section");
  });
});
