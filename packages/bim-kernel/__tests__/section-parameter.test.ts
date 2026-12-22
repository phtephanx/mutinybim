/**
 * @jest-environment node
 *
 * `kernel.section_parameter`: a pack parameter that names a column's or
 * beam's section is authoritative. `set_element_values` setting it redraws the
 * member from the row's answer in the same edit (a column's size, a beam's
 * width, depth and section name), keeps everything else, and refuses in the
 * row's words. An add-on with no kernel edit gets the same.
 *
 * Fails on the code before it: the value changed and the member stayed at
 * its old size, so the stored section and the drawn member disagreed.
 */
import { contribute, definePack, PackSet, withPackSet } from "../src/packs";
import { SECTION_PARAMETER_POINT, sectionParameterRowProblems, type SectionParameterRow, type Beam, type Column } from "../src";
import { element, twoLevels } from "./a13a-fixtures";

/** A toy catalogue: "SQ<n>" is an n x n mm square; anything else is refused. */
const ROW: SectionParameterRow = {
  key: "zz.section",
  label: "ZZ section",
  resolve: ({ value, name, kind }) => {
    const m = typeof value === "string" ? /^sq(\d+)$/i.exec(value.trim()) : null;
    return m ? { name: `SQ${m[1]}`, widthMm: Number(m[1]), depthMm: Number(m[1]) + (kind === "beam" ? 100 : 0) } : `${name}: "${String(value)}" isn't a ZZ section; use SQ<n>.`;
  },
};
const pack = definePack({ id: "zz", name: "ZZ sections", version: "1.0.0", kernel: "^1.14.0" }, [contribute(SECTION_PARAMETER_POINT, [ROW])]);
const inPack = <T>(fn: () => T): T => withPackSet(PackSet.create([pack]), fn);

function frame() {
  const m = twoLevels("section-parameter");
  m.ok({ type: "create_phase", phaseId: "ph-new", name: "New" });
  m.ok({ type: "create_element", elementId: "c1", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 1000, y: 2000 }, rotationDeg: 30 }, size: { widthMm: 300, depthMm: 300 }, topLevelId: "L2", values: { "zz.section": "SQ300", mark: "C1" } });
  m.ok({ type: "create_element", elementId: "b1", levelId: "L2", kind: "beam", label: "SQ200", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { widthMm: 200, depthMm: 300 }, values: { "zz.section": "SQ200" } });
  m.ok({ type: "set_element_phases", ids: ["c1", "b1"], phaseCreated: "ph-new" });
  return m;
}

describe("a section parameter redraws the member it is set on", () => {
  it("resizes a column in place: same id, placement, mark and phase", () => inPack(() => {
    const m = frame();
    const before = element(m.head, "c1") as Column;
    m.ok({ type: "set_element_values", elementIds: ["c1"], values: { "zz.section": "sq450" } });
    const after = element(m.head, "c1") as Column;
    expect(after.values?.["zz.section"]).toBe("SQ450");
    expect(after.size).toEqual({ x: 450, y: 450 });
    expect({ ...after, size: before.size, values: before.values, version: before.version, authoredRev: before.authoredRev }).toEqual(before);
    expect(after.values?.["mark"]).toBe("C1");
    expect(after.phaseCreated).toBe("ph-new");
  }));

  it("resizes a beam and renames it where it showed the section", () => inPack(() => {
    const m = frame();
    m.ok({ type: "set_element_values", elementIds: ["b1"], values: { "zz.section": "SQ250" } });
    const b = element(m.head, "b1") as Beam;
    expect({ name: b.sectionName, w: b.widthMm, d: b.depthMm, v: b.values?.["zz.section"] }).toEqual({ name: "SQ250", w: 250, d: 350, v: "SQ250" });
  }));

  it("rejects detail keys claimed by two rows or already used as a section name", () => {
    const details = { ...ROW, detailKeys: ["zz.wall"] };
    expect(sectionParameterRowProblems([details, { ...details, key: "zz.other" }])).toEqual([
      'section parameter zz.other: detail "zz.wall" must have its own unique key',
    ]);
    expect(sectionParameterRowProblems([{ ...ROW, detailKeys: [ROW.key] }])).toHaveLength(1);
  });

  it("asks the row again when only a detail of the section changes, with details the member takes from its type", () => {
    const detailed: SectionParameterRow = {
      ...ROW, detailKeys: ["zz.wall"],
      resolve: ({ value, values }) => (typeof values["zz.wall"] === "number" ? { name: String(value), widthMm: 100 + values["zz.wall"], depthMm: 100 } : `${String(value)} has no wall thickness`),
    };
    const set = PackSet.create([definePack({ id: "zz", name: "ZZ sections", version: "1.0.0", kernel: "^1.16.0" }, [contribute(SECTION_PARAMETER_POINT, [detailed])])]);
    withPackSet(set, () => {
      const m = twoLevels("section-details");
      m.ok({ type: "create_element_type", typeId: "t1", name: "Tube", forKinds: ["column"], values: { "zz.section": "TUBE", "zz.wall": 5 } });
      const at = (x: number) => ({ kind: "point" as const, position: { x, y: 0 } });
      m.ok({ type: "create_element", elementId: "typed", levelId: "L1", kind: "column", typeId: "t1", placement: at(0), size: { widthMm: 105, depthMm: 100 }, topLevelId: "L2" });
      m.ok({ type: "set_element_values", elementIds: ["typed"], values: { "zz.wall": 8 } });
      const typed = element(m.head, "typed") as Column;
      // The section's name stays on the type; only the member's own detail is stored on it.
      expect([typed.size, typed.values]).toEqual([{ x: 108, y: 100 }, { "zz.wall": 8 }]);
      m.ok({ type: "set_element_values", elementIds: ["typed"], values: { "zz.wall": null } });
      expect((element(m.head, "typed") as Column).size).toEqual({ x: 105, y: 100 });
      m.ok({ type: "create_element", elementId: "own", levelId: "L1", kind: "column", placement: at(3000), size: { widthMm: 300, depthMm: 300 }, topLevelId: "L2" });
      // A detail with no section to describe redraws nothing.
      m.ok({ type: "set_element_values", elementIds: ["own"], values: { "zz.wall": 9 } });
      expect((element(m.head, "own") as Column).size).toEqual({ x: 300, y: 300 });
    });
  });

  it("replaces an outline of the same size through a section parameter alone", () => inPack(() => {
    const m = frame();
    const sectionOutline = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 0, y: 300 }];
    m.ok({ type: "create_element", elementId: "triangle", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 0, y: 0 } }, sectionOutline });
    const pick = m.ok({ type: "set_element_values", elementIds: ["triangle"], values: { "zz.section": "SQ300" } });
    expect((element(m.head, "triangle") as Column).sectionOutline).toBeUndefined();
    m.ok({ type: "undo", revision: pick.revision });
    expect((element(m.head, "triangle") as Column).sectionOutline).toEqual(sectionOutline);
  }));

  it("refuses in the row's words and changes nothing", () => inPack(() => {
    const m = frame();
    const head = m.head;
    const r = m.submit({ type: "set_element_values", elementIds: ["c1", "b1"], values: { "zz.section": "HSS8" } });
    expect(r).toEqual({ ok: false, message: expect.stringContaining(`Column c1 (C1): "HSS8" isn't a ZZ section`) });
    expect(m.head).toBe(head);
  }));

  it("leaves the member drawn as it is when the value is cleared, and the section name goes back to the default", () => inPack(() => {
    const m = frame();
    m.ok({ type: "set_element_values", elementIds: ["c1", "b1"], values: { "zz.section": null } });
    expect((element(m.head, "c1") as Column).size).toEqual({ x: 300, y: 300 });
    const b = element(m.head, "b1") as Beam;
    expect({ name: b.sectionName, w: b.widthMm, d: b.depthMm }).toEqual({ name: "Beam", w: 200, d: 300 });
  }));

  it("without the add-on the value is only a value, as before", () => {
    const m = frame();
    m.ok({ type: "set_element_values", elementIds: ["c1"], values: { "zz.section": "SQ450" } });
    expect((element(m.head, "c1") as Column).size).toEqual({ x: 300, y: 300 });
  });

  it("checks its rows", () => {
    expect(sectionParameterRowProblems([ROW, { ...ROW, label: " " }])).toEqual(["section parameter zz.section is declared twice", "section parameter zz.section has no label"]);
  });
});
