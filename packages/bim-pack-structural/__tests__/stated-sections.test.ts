/**
 * @jest-environment node
 *
 * A wide flange the catalogue lacks, given with its own published dimensions
 * (`struct.section_definition` beside `struct.section`): every reader of the
 * member's section takes it, and a property nobody gave is named as missing,
 * never worked out from the plates.
 *
 * Fails on the code before it: the name was refused, and written past the
 * refusal the member had no section, weight or body of its own.
 *
 * Every section here is made up. Hand checks (inches):
 * DW13X58: 2 x 10 x 0.6 + 11.8 x 0.4 = 16.72 in² of plate, about 56.9 lb/ft.
 * DW15X39: 2 x 7 x 0.5 + 14 x 0.3 = 11.20 in² of plate, about 38.1 lb/ft.
 */
import { catalogueSectionOf, measureElement, sectionOutlineBox, type Beam, type Column, type ParamValue } from "@permitzip/bim-kernel";
import { qty, to } from "@permitzip/bim-units";
import { element, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { frameOf, memberSectionNamed, readSectionDefinition, sectionDefinitionText, sectionProblem, STEEL_BEAM_BODY, STEEL_BEAM_PLAN_GRAPHICS, STEEL_COLUMN_PLAN_GRAPHICS, structuralLoadPath, STRUCTURAL_FIELD_PROVIDER, type WideFlangeDefinition } from "../src";
import { beamSectionUnresolved } from "../src/lint";
import { BEAM_TYPE, twoBayFrame } from "./two-bay-frame";

const inch = (n: number) => qty("length", n, "in");
const DW13: WideFlangeDefinition = {
  name: "DW13X58", depth: inch(13), flangeWidth: inch(10), webThickness: inch(0.4), flangeThickness: inch(0.6),
  weight: qty("line_load", 58, "plf"), area: qty("area", 17.05, "in2"), ix: qty("second_moment_of_area", 524, "in4"), sx: qty("section_modulus", 80.6, "in3"),
  source: "Made-up section, test data",
};
const DW15: WideFlangeDefinition = {
  name: "DW15X39", depth: inch(15), flangeWidth: inch(7), webThickness: inch(0.3), flangeThickness: inch(0.5),
  weight: qty("line_load", 39, "plf"), source: "Made-up section, test data",
};
const text = (def: WideFlangeDefinition): string => {
  const out = sectionDefinitionText(def);
  if ("problem" in out) throw new Error(out.problem);
  return out.text;
};
const why = (def: WideFlangeDefinition): string => {
  const out = sectionDefinitionText(def);
  return "problem" in out ? out.problem : "accepted";
};
const KG_PER_M = (plf: number) => plf * 0.45359237 / 0.3048;
const IN2 = 0.00064516;

const FT = 304.8;
function frame(values: Readonly<Record<string, ParamValue>> = { "struct.section": "DW13X58", "struct.section_definition": text(DW13) }) {
  const m = twoLevels("stated-sections");
  m.ok({ type: "create_element", elementId: "c1", levelId: "L1", kind: "column", classId: "struct.column_steel", placement: { kind: "point", position: { x: 0, y: 0 } }, topLevelId: "L2", values: { "struct.section": "W10X33", mark: "C1" } });
  m.ok({ type: "create_element", elementId: "b1", levelId: "L2", kind: "beam", classId: "struct.beam_steel", label: "W16X26", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 20 * FT, y: 0 } }, values: { "struct.section": "W16X26" } });
  m.ok({ type: "set_element_values", elementIds: ["c1", "b1"], values });
  return m;
}
const read = (m: ReturnType<typeof frame>, id: string, path: string) => {
  const el = element(m.head, id);
  const f = (STRUCTURAL_FIELD_PROVIDER.fields ?? []).find((x) => x.path === path && x.classes.some((c) => c.startsWith(`struct.${el.kind}`)));
  return f?.read?.(el, { elements: m.head.elements });
};

describe("a section definition", () => {
  it("keeps the published numbers and leaves the ones nobody gave empty", () => {
    const read13 = readSectionDefinition(text(DW13));
    const read15 = readSectionDefinition(text(DW15));
    if (!read13 || !("section" in read13) || !read15 || !("section" in read15)) throw new Error("not read");
    const s = read13.section;
    expect([s.id, s.label, s.source, s.verified]).toEqual(["DW13X58", "DW13×58", "Made-up section, test data", false]);
    expect(to(s.depth, "in")).toBeCloseTo(13, 6);
    expect(to(s.weight, "plf")).toBeCloseTo(58, 6);
    expect(to(s.ix!, "in4")).toBeCloseTo(524, 4);
    expect([read15.section.area, read15.section.ix, read15.section.sx]).toEqual([null, null, null]);
  });

  it.each<[string, Partial<WideFlangeDefinition>, RegExp]>([
    ["no name", { name: " " }, /needs the name/],
    ["square tube", { name: " HSS 8×8×1/2 " }, /names a hollow section/],
    ["round tube", { name: "HSS6.625X0.280" }, /names a hollow section/],
    ["no source", { source: "" }, /say where "DW13X58"'s dimensions come from/],
    ["a zero depth", { depth: inch(0) }, /depth must be greater than zero/],
    ["flanges deeper than the section", { flangeThickness: inch(7) }, /flanges are thicker than its depth/],
    ["a web wider than the flange", { webThickness: inch(10) }, /web is as thick as its flange is wide/],
    ["inches typed as feet", { depth: qty("length", 13, "ft") }, /check the units/],
    ["a weight in the wrong unit", { weight: qty("line_load", 58, "N/m") }, /make about 56\.9 lb\/ft .* not the 3\.97 lb\/ft/],
    ["another section's area", { area: qty("area", 30, "in2") }, /area is .* check it/],
    ["the weak-axis inertia", { ix: qty("second_moment_of_area", 100, "in4") }, /ix is .* strong axis/],
    ["another section's modulus", { sx: qty("section_modulus", 8, "in3") }, /sx is .* strong axis/],
    ["a steel catalogue name", { name: "w16x26" }, /W16X26 is already in the Structural catalogue/],
    ["a precast catalogue name", { name: "PC24X24" }, /PC24X24 is already in the Structural catalogue/],
    ["a source too long to keep", { source: "x".repeat(141) }, /at most 140 characters/],
  ])("refuses %s in words", (_what, change, words) => {
    expect(why({ ...DW13, ...change })).toMatch(words);
  });

  it("always fits the length a stored text value may have", () => {
    const longest = { ...DW13, name: "N".repeat(40), source: "s".repeat(140), depth: qty("length", 330.123456789, "mm"), ix: qty("second_moment_of_area", 218_106_123.456789, "mm4") };
    expect(text(longest).length).toBeLessThanOrEqual(400);
  });

  it("counts only for the name it carries, and says so when it doesn't", () => {
    const stored = text(DW13);
    expect(memberSectionNamed(" dw13×58 ", stored)?.id).toBe("DW13X58");
    expect(memberSectionNamed("DW13X59", stored)).toBeNull();
    // A catalogue name is the catalogue's, whatever is stored beside it for another section.
    expect(memberSectionNamed("W8X31", stored)?.label).toBe("W8×31");
    expect(sectionProblem("DW13X58", "column", stored)).toBeNull();
    expect(sectionProblem("DW13X59", "column", stored)).toContain("The dimensions stored with it are for DW13X58.");
    expect(sectionProblem("DW13X58", "column", "{not json")).toContain("The dimensions stored with it can't be used: it isn't a section definition.");
    expect(sectionProblem("DW13X58", "column")).toContain("give its name with its own published dimensions, weight and source");
    expect(readSectionDefinition(JSON.stringify({ name: "DW13X58", depth: 330 }))).toEqual({ problem: "its flangeWidth is missing or isn't a usable value" });
  });
});

describe("a member with a section of its own", () => {
  it("is drawn, named, sized and weighed from it", () => {
    const m = frame();
    const c = element(m.head, "c1") as Column;
    const b = element(m.head, "b1") as Beam;
    expect(c.size).toEqual({ x: 254, y: 330.2 });
    expect([b.sectionName, b.widthMm, b.depthMm]).toEqual(["DW13X58", 254, 330.2]);
    for (const el of [c, b]) {
      const profile = catalogueSectionOf(el, m.head.elements)!;
      expect([profile.name, profile.stated]).toEqual(["DW13X58", true]);
      expect(sectionOutlineBox(profile.outline)).toMatchObject({ width: 254, depth: 330.2 });
      expect(read(m, el.id, "section")).toBe("DW13×58");
      const values = measureElement(m.head.elements, el)!.values;
      const lengthM = values["qto.length"] ?? values["qto.height"]!;
      expect(values["qto.mass"]).toBeCloseTo(KG_PER_M(58) * lengthM, 6);
      expect(values["qto.volume"]).toBeCloseTo(17.05 * IN2 * lengthM, 6);
    }
    expect(frameOf(m.head).beams[0]?.section?.id).toBe("DW13X58");
    const parts = STEEL_BEAM_BODY.solids(b, { elements: m.head.elements, floorMm: 0 });
    expect(parts?.length).toBeGreaterThan(0);
    expect(beamSectionUnresolved(m.head, b)).toBeNull();
    const damaged = { ...b, values: { ...b.values, "struct.section_definition": "invalid" } };
    expect(beamSectionUnresolved(m.head, damaged)?.rule).toBe("struct.beam_section_unresolved");
    expect(STEEL_BEAM_BODY.solids(damaged, { elements: m.head.elements, floorMm: 0 })).toEqual([]);
    const ctx = { elements: m.head.elements, scale: 48, levelId: "L2", detail: "fine", drawing: "sheet", lookingUp: false, discipline: "structure", connectedTo: () => null } as const;
    expect(JSON.stringify(STEEL_BEAM_PLAN_GRAPHICS.planGraphics(b, ctx))).toContain("DW13×58");
    // The column's cut in plan is the I, 330.2 mm across its depth.
    expect(JSON.stringify(STEEL_COLUMN_PLAN_GRAPHICS.planGraphics(c, { ...ctx, levelId: "L1" }))).toContain("165.1");
  });

  it("measures its drawn plates when no area was given", () => {
    const m = frame({ "struct.section": "DW15X39", "struct.section_definition": text(DW15) });
    const values = measureElement(m.head.elements, element(m.head, "b1"))!.values;
    expect(values["qto.volume"]).toBeCloseTo(11.2 * IN2 * 6.096, 6);
    expect(values["qto.mass"]).toBeCloseTo(KG_PER_M(39) * 6.096, 6);
  });

  it("flags a shared name with inconsistent properties without pooling member values", () => {
    const m = frame();
    const assign = (def: WideFlangeDefinition) =>
      m.ok({ type: "set_element_values", elementIds: ["c1"], values: { "struct.section_definition": text(def) } });
    assign({ ...DW13, source: "The same dimensions in another handbook" });
    expect(structuralLoadPath(m.head).problems.join(" ")).not.toContain("different properties");
    assign({ ...DW13, name: "dw13×58", flangeWidth: inch(10.2) });
    expect(structuralLoadPath(m.head).problems).toContainEqual(expect.stringMatching(/different properties on b1 and c1/));
    expect((element(m.head, "b1") as Beam).widthMm).toBe(254);
    expect((element(m.head, "c1") as Column).size.x).toBeCloseTo(259.1, 6);
  });

  it("follows a changed definition alone, and drops it for a catalogue section", () => {
    const m = frame();
    m.ok({ type: "set_element_values", elementIds: ["c1", "b1"], values: { "struct.section_definition": text({ ...DW13, flangeWidth: inch(10.2) }) } });
    expect((element(m.head, "c1") as Column).size.x).toBeCloseTo(259.1, 6);
    expect((element(m.head, "b1") as Beam).widthMm).toBeCloseTo(259.1, 6);
    m.ok({ type: "set_element_values", elementIds: ["c1"], values: { "struct.section": "W8X31", "struct.section_definition": null } });
    const c = element(m.head, "c1") as Column;
    expect([c.size, c.values?.["struct.section_definition"]]).toEqual([{ x: 203.2, y: 203.2 }, undefined]);
  });

  it("can't lose its dimensions and keep the name", () => {
    const m = frame();
    const r = m.submit({ type: "set_element_values", elementIds: ["b1"], values: { "struct.section_definition": null } });
    expect(r.ok ? "" : r.message).toContain(`"DW13X58" isn't a section in the Structural catalogue`);
  });

  it("is refused on a precast member", () => {
    const m = twoLevels("stated-on-precast");
    m.ok({ type: "create_element", elementId: "pc", levelId: "L1", kind: "column", classId: "struct.column_precast", placement: { kind: "point", position: { x: 0, y: 0 } }, topLevelId: "L2", values: { "struct.section": "PC24X24" } });
    const r = m.submit({ type: "set_element_values", elementIds: ["pc"], values: { "struct.section": "DW13X58", "struct.section_definition": text(DW13) } });
    expect(r.ok ? "" : r.message).toContain("DW13X58 is a steel section");
  });

  it("comes from the element type, and members follow when the type's dimensions change", () => {
    const m = twoLevels("stated-type");
    m.ok({ type: "create_element_type", typeId: "t1", name: "Old column", forKinds: ["column"], values: { "struct.section": "DW13X58", "struct.section_definition": text(DW13) } });
    m.ok({ type: "create_element", elementId: "c1", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "t1", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 254, depthMm: 330.2 }, topLevelId: "L2" });
    expect(catalogueSectionOf(element(m.head, "c1") as Column, m.head.elements)?.name).toBe("DW13X58");
    m.ok({ type: "set_element_values", elementIds: ["t1"], values: { "struct.section_definition": text({ ...DW13, flangeWidth: inch(10.2) }) } });
    const c = element(m.head, "c1") as Column;
    expect([c.size, c.values]).toEqual([{ x: 259.1, y: 330.2 }, undefined]);
  });
});

describe("the load path with a section of its own", () => {
  const typed = (def: WideFlangeDefinition) => {
    const m = twoBayFrame();
    const type = m.elements[BEAM_TYPE];
    if (type?.kind !== "element_type") throw new Error("missing beam type");
    return structuralLoadPath({ ...m, elements: { ...m.elements, [BEAM_TYPE]: { ...type, values: { ...type.values, "struct.section": def.name, "struct.section_definition": text(def), "struct.elastic_modulus": 29_000 } } } });
  };

  it("carries the given weight, and uses the given Ix", () => {
    const b2 = typed(DW13).beams.find((b) => b.id === "B2")!;
    expect(b2.maxDeflection).toBeGreaterThan(0);
    const other = typed(DW15).beams.find((b) => b.id === "B2")!;
    expect(to(qty("line_load", b2.uniformDead - other.uniformDead, "N/m"), "plf")).toBeCloseTo(58 - 39, 6);
  });

  it("leaves out a deflection that needs an Ix nobody gave, and says which one", () => {
    const lp = typed(DW15);
    expect(lp.beams.find((b) => b.id === "B2")?.maxDeflection).toBeUndefined();
    expect(lp.problems).toEqual(expect.arrayContaining([expect.stringContaining(`deflection omitted: section "DW15X39" was given without its moment of inertia`)]));
  });
});
