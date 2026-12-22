/** @jest-environment node */
import { asRevision, DEFAULT_SETTINGS, planIfcImport, landImport, measureElement, sectionProperties, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";

const PROJECT = { id: "2b7e3c10-4f1a-4d8e-9b55-0c6f7a8e9d21", name: "Catalogue section edits" };
const READ = { sourceId: "rt", label: "Round trip", disciplines: ["architecture", "structure"] } as const;
const blank = (): ModelState => ({ modelId: "read", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const outline = [{ x: 0, y: 0 }, { x: 0, y: -150 }, { x: 10, y: -150 }, { x: 10, y: -10 }, { x: 100, y: -10 }, { x: 100, y: 0 }];

it("sweeps the selected catalogue section after a type or instance edit, keeping nominal area distinct from the corners", () => {
  const m = twoLevels("catalogue-edit");
  m.ok({ type: "create_element_type", typeId: "profile", name: "Custom", forKinds: ["beam"] });
  m.ok({ type: "create_element", elementId: "beam", levelId: "L1", kind: "beam", classId: "struct.beam_steel", typeId: "profile", sectionOutline: outline, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
  m.ok({ type: "create_element", elementId: "post", levelId: "L1", kind: "column", classId: "struct.column_steel", sectionOutline: outline, placement: { kind: "point", position: { x: 9000, y: 0 }, rotationDeg: 30 }, size: { heightMm: 3000 } });
  m.ok({ type: "set_element_values", elementIds: ["profile", "post"], values: { "struct.section": "W12X26" } });
  const out = exportIfc({ model: m.head, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  const source = readIfcSource(out.text, READ);
  const after = landImport(blank(), importIfc(out.text, { model: blank(), referenceId: "ref", sourceKey: "rt", ...READ }).records).model;
  for (const id of ["beam", "post"]) {
    const guid = out.report.globalIds[id];
    const member = source.products.find((p) => p.sourceId === guid)!;
    const base = member.geometry.extrusions[0]!.base;
    const plan = base.map((p) => id === "beam" ? { x: p.y, y: p.z } : { x: p.x, y: p.y });
    // The true web and flange thicknesses. The drawn profile omits the root fillets in the nominal area.
    const drawn = (2 * 6.49 * 0.38 + (12.2 - 2 * 0.38) * 0.23) * 25.4 ** 2;
    expect(sectionProperties(plan).areaMm2).toBeCloseTo(drawn, 3);
    expect(member.catalogueProfile).toBe(true);
    const got = Object.values(after.elements).find((el) => "provenance" in el && el.provenance?.ifcGlobalId === guid);
    if (got?.kind !== "beam" && got?.kind !== "column") throw new Error(id + " did not land");
    expect(got.sectionOutline).toBeUndefined();
    const values = measureElement(after.elements, got)!.values;
    expect(values).toEqual(measureElement(m.head.elements, m.head.elements[id]!)!.values);
    const length = id === "beam" ? 6 : 3;
    expect(values["qto.volume"]).toBeCloseTo(7.65 * 0.00064516 * length, 8);
    expect(values["qto.mass"]).toBeCloseTo(26 * 0.45359237 / 0.3048 * length, 6);
  }
  expect(out.text).toContain("'CatalogueSectionArea'");
  expect(out.text).toContain("'DrawnSectionArea'");
});

it("carries a section given with its own dimensions through the file, from the member and from its type", () => {
  // Made up, not a rolled shape: 13 x 10 in., 0.4 in. web, 0.6 in. flanges, 58 lb/ft, no published area.
  const definition = JSON.stringify({ name: "DW13X58", depth: 330.2, flangeWidth: 254, webThickness: 10.16, flangeThickness: 15.24, weight: 846.4463, source: "Made-up section" });
  const values = { "struct.section": "DW13X58", "struct.section_definition": definition };
  const m = twoLevels("stated-section");
  m.ok({ type: "create_element_type", typeId: "profile", name: "Old beam", forKinds: ["beam"], values });
  m.ok({ type: "create_element", elementId: "beam", levelId: "L1", kind: "beam", classId: "struct.beam_steel", typeId: "profile", size: { widthMm: 254, depthMm: 330.2 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
  m.ok({ type: "create_element", elementId: "post", levelId: "L1", kind: "column", classId: "struct.column_steel", placement: { kind: "point", position: { x: 9000, y: 0 }, rotationDeg: 30 }, size: { widthMm: 254, depthMm: 330.2, heightMm: 3000 }, values });
  const out = exportIfc({ model: m.head, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  expect(out.text).toContain("'SectionDefinition'");
  expect(out.text).toMatch(/'SectionSource',\$,IFCLABEL\('Stated'\)|'SectionSource',\$,IFCTEXT\('Stated'\)/);
  // No area was given, so the file gives only the drawn one.
  expect(out.text).not.toContain("'CatalogueSectionArea'");
  expect(out.text).not.toContain("'StatedSectionArea'");
  const source = readIfcSource(out.text, READ);
  const after = landImport(blank(), importIfc(out.text, { model: blank(), referenceId: "ref", sourceKey: "rt", ...READ }).records).model;
  for (const id of ["beam", "post"]) {
    const guid = out.report.globalIds[id];
    expect(source.products.find((p) => p.sourceId === guid)!.geometry.extrusions[0]!.base).toHaveLength(13); // closed: the first corner again
    const got = Object.values(after.elements).find((el) => "provenance" in el && el.provenance?.ifcGlobalId === guid);
    if (got?.kind !== "beam" && got?.kind !== "column") throw new Error(id + " did not land");
    expect(got.sectionOutline).toBeUndefined();
    expect(got.values).toMatchObject(values);
    const measured = measureElement(after.elements, got)!.values;
    expect(measured).toEqual(measureElement(m.head.elements, m.head.elements[id]!)!.values);
    expect(measured["qto.mass"]).toBeCloseTo(58 * 0.45359237 / 0.3048 * (id === "beam" ? 6 : 3), 3);
  }
});

it("does not use a plain rectangular beam's free label as a steel weight or profile", () => {
  const m = twoLevels("free-label");
  m.ok({ type: "create_element", elementId: "beam", levelId: "L1", kind: "beam", label: "W12X26",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { widthMm: 100, depthMm: 200 } });
  const out = exportIfc({ model: m.head, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  const product = readIfcSource(out.text, READ).products.find((p) => p.sourceId === out.report.globalIds.beam)!;
  expect(product.catalogueProfile).toBeUndefined();
  expect(product.geometry.extrusions[0]!.rectangle).toBeTruthy();
  const values = measureElement(m.head.elements, m.head.elements.beam!)!.values;
  expect(values["qto.mass"]).toBeUndefined();
  expect(values["qto.volume"]).toBeCloseTo(0.12, 9);
});

it.each([{}, { widthMm: 200 }, { depthMm: 400 }, { widthMm: 200, depthMm: 400 }])(
  "distinguishes incomplete beam dimensions %j from an explicit rectangle the size of the display defaults", (size) => {
    const m = twoLevels("axis-only");
    m.ok({ type: "create_element", elementId: "b", levelId: "L2", kind: "beam", size, baseOffsetMm: 125,
      placement: { kind: "line", start: { x: 0, y: 100 }, end: { x: 6000, y: 100 } } });
    const full = "widthMm" in size && "depthMm" in size;
    const out = exportIfc({ model: m.head, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    const source = readIfcSource(out.text, READ).products.find((p) => p.sourceId === out.report.globalIds.b)!;
    expect(source.geometry.extrusions).toHaveLength(full ? 1 : 0);
    if (!full) {
      expect(source.memberAxis?.ends).toEqual([{ x: 0, y: 100, z: 4125 }, { x: 6000, y: 100, z: 4125 }]);
      expect(out.report.warnings).toContainEqual(expect.stringContaining("section is incomplete"));
    }
    const back = (text: string) => importIfc(text, { model: blank(), referenceId: "ref", sourceKey: "rt", ...READ }).records;
    const after = landImport(blank(), back(out.text)).model;
    const got = Object.values(after.elements).find((el) => el.kind === "beam");
    if (got?.kind !== "beam") throw new Error("beam did not land");
    expect(got.widthMm).toBe("widthMm" in size ? 200 : undefined);
    expect(got.depthMm).toBe("depthMm" in size ? 400 : undefined);
    const values = measureElement(after.elements, got)!.values;
    expect(values["qto.length"]).toBe(6);
    expect(values["qto.volume"]).toBe(full ? 0.48 : undefined);
    if (!full) {
      const noBeam = (file: string) => expect(back(file).some((e) => e.kind === "beam")).toBe(false);
      noBeam(out.text.replace("'AxisOnly'", "'Other'"));
      noBeam(out.text.replace("'Curve3D'", "'Curve2D'"));
    }
  },
);

it("retains the void of a rotated catalogue column and refuses an altered or missing inner ring", () => {
  const m = twoLevels("catalogue-hollow");
  m.ok({ type: "create_element", elementId: "tube", levelId: "L1", kind: "column", classId: "struct.column_steel",
    material: "steel", values: { "struct.section": "HSS10X6X3/8" },
    placement: { kind: "point", position: { x: 1000, y: 1500 }, rotationDeg: 30 }, size: { widthMm: 152.4, depthMm: 254, heightMm: 3000 } });
  const out = exportIfc({ model: m.head, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  const source = readIfcSource(out.text, READ);
  const tube = source.products.find((p) => p.sourceId === out.report.globalIds.tube);
  const body = tube?.geometry.extrusions[0];
  if (!tube || !body || !body.holes?.[0]) throw new Error("Expected a hollow profile");
  expect(tube.catalogueProfile).toBe(true);
  expect(body.holes).toHaveLength(1);
  const volume = (10 * 6 - 9.25 * 5.25) * 0.0254 ** 2 * 3;
  const after = landImport(blank(), importIfc(out.text, { model: blank(), referenceId: "ref", sourceKey: "rt", ...READ }).records).model;
  for (const model of [m.head, after]) {
    const col = Object.values(model.elements).find((el) => el.kind === "column");
    if (!col) throw new Error("Tube did not land");
    const values = measureElement(model.elements, col)?.values;
    expect(values?.["qto.volume"]).toBeCloseTo(volume, 8);
    expect(values?.["qto.mass"]).toBeUndefined();
  }
  const accepts = (product: typeof tube) => planIfcImport({ ...source, products: [product] },
    { model: blank(), referenceId: "ref", sourceKey: "rt" }).records.some((r) => r.kind === "column");
  expect(accepts({ ...tube, catalogueProfile: false })).toBe(false);
  const moved = body.holes[0].map((p) => ({ ...p, x: p.x + 2 }));
  expect(accepts({ ...tube, geometry: { ...tube.geometry, extrusions: [{ ...body, holes: [moved] }] } })).toBe(false);
  expect(accepts({ ...tube, geometry: { ...tube.geometry, unread: null, extrusions: [{ ...body, holes: [] }] } })).toBe(false);
});
