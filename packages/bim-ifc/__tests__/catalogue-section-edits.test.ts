/** @jest-environment node */
import { asRevision, DEFAULT_SETTINGS, landImport, measureElement, sectionProperties, type ModelState } from "@permitzip/bim-kernel";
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
