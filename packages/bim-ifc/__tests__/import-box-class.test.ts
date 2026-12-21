/** @jest-environment node */
import { activeClassRegistry, buildClassIndex, landImport, withUpgradePolicy, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, importIfc, readIfcSource, readStep, resolveIfcClass } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "class", sourceId: "v1", label: "Class check", disciplines: ["architecture"] };
const project = { id: "sheets", name: "Sheet controls" };
const timeStamp = "2026-12-01T00:00:00";

function fixture(entity: string, rest: string, assign?: (t: IfcText, id: number) => void) {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  const body = t.body([t.extrude(t.rect(200, 100), 3000)]);
  const id = t.product("Level 1", entity, "Thing", [1000, 2000, 0], body, rest, { tag: "T-1" });
  assign?.(t, id);
  return t.text();
}

function roundTrip(text: string) {
  const plan = importIfc(text, opts);
  expect(plan.report.converted).toBe(1);
  expect(plan.report.notes[0]).toContain("IFC export keeps the original classes");
  const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
  const out = exportIfc({ model, project, timeStamp });
  const file = readStep(out.text);
  expect(danglingReferences(file)).toEqual([]);
  const rows = [...file.entities.values()];
  expect(rows.some((r) => r.type.startsWith("IFCBUILDINGELEMENTPROXY"))).toBe(false);
  const back = readIfcSource(out.text, opts).products.find((p) => p.tag === "T-1");
  expect(back?.geometry.bounds).toEqual({ min: { x: 900, y: 1950, z: 0 }, max: { x: 1100, y: 2050, z: 3000 } });
  expect(importIfc(out.text, opts).report.converted).toBe(1);
  return { rows, back };
}

describe("IFC classes on exact generic boxes", () => {
  it.each([
    ["IFCMEMBER", ".MULLION.", "MULLION"],
    ["IFCPLATE", ".SHEET.", "SHEET"],
    ["IFCCOVERING", ".INSULATION.", "INSULATION"],
    ["IFCBUILDINGELEMENTPART", ".NOTDEFINED.", "NOTDEFINED"],
    ["IFCRAMPFLIGHT", ".STRAIGHT.", "STRAIGHT"],
    ["IFCSTAIRFLIGHT", "$,$,$,$,.STRAIGHT.", "STRAIGHT"],
    ["IFCCOVERING", "$", null],
  ] as const)("writes the occurrence and its correct type for %s %s", (entity, rest, classification) => {
    const { rows, back } = roundTrip(fixture(entity, rest));
    const occurrence = rows.find((r) => r.type === entity);
    const type = rows.find((r) => r.type === entity + "TYPE");
    expect(occurrence?.args.at(-1)).toEqual(classification ? { kind: "enum", value: classification } : { kind: "null" });
    expect(type?.args[9]).toEqual({ kind: "enum", value: classification ?? "NOTDEFINED" });
    expect(back?.entity.toUpperCase()).toBe(entity);
    expect(back?.predefinedType).toBe(classification);
    expect(back?.typeName).toBe("Thing");
  });

  const in4x3 = (text: string) => text.replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('IFC4X3_ADD2'))");

  it.each([
    ["IFCTRACKELEMENT", "SLEEPER", "IFC4X3_ADD2"],
    ["IFCCOURSE", "PAVEMENT", "IFC4X3_ADD2"],
    ["IFCDISCRETEACCESSORY", "FILLER", "IFC4X3_ADD2"],
    ["IFCDISCRETEACCESSORY", "BRACKET", "IFC4"],
  ] as const)("keeps %s with a %s type from an %s file", (entity, value, schema) => {
    const text = fixture(entity, "$", (t, id) => t.type(entity + "TYPE", "Typed", [id], value));
    const { rows, back } = roundTrip(schema === "IFC4" ? text : in4x3(text));
    expect(rows.find((r) => r.type === entity)?.args[8]).toEqual({ kind: "null" });
    expect(rows.find((r) => r.type === entity + "TYPE")?.args[9]).toEqual({ kind: "enum", value });
    expect(back?.entity.toUpperCase()).toBe(entity);
    expect(back).toMatchObject({ predefinedType: value, typeName: "Typed" });
  });

  it.each(["IFCTRACKELEMENT", "IFCCOURSE", "IFCDISCRETEACCESSORY"])("links %s typed USERDEFINED: the label it needs isn't kept", (entity) => {
    const text = in4x3(fixture(entity, "$", (t, id) => t.type(entity + "TYPE", "Own", [id], "USERDEFINED")));
    expect(importIfc(text, opts).report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([
      { reason: "a generic model cannot preserve its classification on export", count: 1 },
    ]);
  });

  it("links an IFC2X3 discrete accessory whose type can't say what it is (no predefined type in IFC2X3)", () => {
    const text = fixture("IFCDISCRETEACCESSORY", "", (t, id) => {
      const type = t.add("IFCDISCRETEACCESSORYTYPE", `${t.guid()},$,'Bracket A',$,$,$,$,$,$`);
      t.add("IFCRELDEFINESBYTYPE", `${t.guid()},$,$,$,(#${id}),#${type}`);
    }).replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('IFC2X3'))");
    expect(importIfc(text, opts).report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([
      { reason: "a generic model cannot preserve its classification on export", count: 1 },
    ]);
  });

  it.each([["IFCTRACKELEMENT", "IFC4"], ["IFCCOURSE", "IFC2X3"]])("links %s from an %s file, a schema without that class", (entity, schema) => {
    const text = fixture(entity, schema === "IFC2X3" ? "" : "$").replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('" + schema + "'))");
    expect(importIfc(text, opts).report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([
      { reason: "a generic model cannot preserve its classification on export", count: 1 },
    ]);
  });

  it.each(["IFC2X3", "IFC4", "IFC4X3_ADD2"])("keeps a type-only classification in %s", (schema) => {
    const text = fixture("IFCMEMBER", schema === "IFC2X3" ? "" : "$", (t, id) => t.type("IFCMEMBERTYPE", "Exterior mullion", [id], "MULLION"));
    const { rows, back } = roundTrip(text.replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('" + schema + "'))"));
    expect(rows.find((r) => r.type === "IFCMEMBER")?.args[8]).toEqual({ kind: "null" });
    expect(rows.find((r) => r.type === "IFCMEMBERTYPE")?.args[9]).toEqual({ kind: "enum", value: "MULLION" });
    expect(back).toMatchObject({ entity: "IfcMember", predefinedType: "MULLION", typeName: "Exterior mullion" });
  });

  it("keeps unset and explicitly typed occurrences distinct on the same file type", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const body = t.body([t.extrude(t.rect(200, 100), 3000)]);
    const ids = ["$", ".MULLION.", ".NOTDEFINED."].map((kind, i) =>
      t.product("Level 1", "IFCMEMBER", "Post", [i * 1000, 0, 0], body, kind, { tag: "M" + i }));
    t.type("IFCMEMBERTYPE", "Post", ids, "MULLION");
    const plan = importIfc(t.text(), opts);
    const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const rows = readIfcSource(exportIfc({ model, project, timeStamp }).text, opts).products;
    const mapped = [0, 1, 2].map((i) => rows.find((p) => p.tag === "M" + i)?.partExportClass);
    expect(mapped).toEqual([null, "MULLION", "NOTDEFINED"].map((occurrence) => ({ occurrence, type: "MULLION" })));
  });

  it.each([
    ["IFCFLOWTERMINAL", ""], ["IFCFLOWCONTROLLER", ""], ["IFCFLOWMOVINGDEVICE", ""],
    ["IFCENERGYCONVERSIONDEVICE", ""], ["IFCDISTRIBUTIONELEMENT", ""],
    ["IFCSTAIRFLIGHT", "12,11,170.,250.,.STRAIGHT."],
    ["IFCPLATE", ".UNKNOWN."], ["IFCPLATE", "'SHEET'"], ["IFCMEMBER", ".USERDEFINED."],
  ])("links %s %s when the source class cannot be written faithfully", (entity, rest) => {
    const { records, report } = importIfc(fixture(entity, rest), opts);
    expect(records.some((r) => r.kind === "part" || r.kind === "part_type")).toBe(false);
    expect(report.classes.find((c) => c.classId === "gen.generic_model")?.linked).toEqual([
      { reason: "a generic model cannot preserve its classification on export", count: 1 },
    ]);
  });

  it.each([
    ["wrong entity", "IFCPLATETYPE", "SHEET"],
    ["conflicting type", "IFCMEMBERTYPE", "STRINGER"],
    ["invalid type", "IFCMEMBERTYPE", "UNKNOWN"],
    ["unsupported label", "IFCMEMBERTYPE", "USERDEFINED"],
    ["two assignments", "IFCMEMBERTYPE", "MULLION"],
  ])("links an ambiguous classification (%s)", (why, type, value) => {
    const text = fixture("IFCMEMBER", ".MULLION.", (t, id) => {
      t.type(type, "Declared", [id], value);
      if (why === "two assignments") t.type(type, "Other", [id], value);
    });
    expect(importIfc(text, opts).report.stayLinked).toBe(1);
  });

  it("checks the input schema as well as the export schema", () => {
    const text = fixture("IFCMEMBER", "$", (t, id) => t.type("IFCMEMBERTYPE", "Bridge", [id], "ARCH_SEGMENT"));
    expect(importIfc(text, opts).report.stayLinked).toBe(1);
    expect(roundTrip(text.replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('IFC4X3_ADD2'))")).back?.predefinedType).toBe("ARCH_SEGMENT");
  });

  it.each(["missing name", "missing identifier", "unresolved type"])("rejects a related type with %s", (why) => {
    const text = fixture("IFCPLATE", ".SHEET.", (t, id) => {
      const guid = why === "missing identifier" ? "$" : t.guid();
      const name = why === "missing name" ? "$" : "'Sheet'";
      const ref = why === "unresolved type" ? 99999 : t.add("IFCPLATETYPE", `${guid},$,${name},$,$,$,$,$,$,.SHEET.`);
      t.add("IFCRELDEFINESBYTYPE", `${t.guid()},$,$,$,(#${id}),#${ref}`);
    });
    expect(importIfc(text, opts).report.stayLinked).toBe(1);
  });

  it("respects an explicit export mapping over imported classification", () => {
    const plan = importIfc(fixture("IFCPLATE", ".SHEET."), opts);
    const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const part = Object.values(model.elements).find((e) => e.kind === "part");
    const type = part?.kind === "part" ? model.elements[part.typeId] : null;
    if (!part || type?.kind !== "part_type") throw new Error("Expected a plate and its type");
    const registry = activeClassRegistry();
    const mapped = resolveIfcClass(registry, buildClassIndex(registry, model), part, type.definition, {
      entity: "IfcBuildingElementProxy", predefinedType: "USERDEFINED", objectType: "Owner's proxy",
    });
    expect(mapped).toMatchObject({ entity: "IfcBuildingElementProxy", predefinedType: "USERDEFINED", objectType: "Owner's proxy" });
  });

  it("keeps legacy proxies and does not treat old or unsupported provenance as a class hint", () => {
    const plan = importIfc(fixture("IFCBUILDINGELEMENTPROXY", "$"), opts);
    const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const type = Object.values(model.elements).find((e) => e.kind === "part_type");
    if (type?.kind !== "part_type") throw new Error("Expected the proxy's part type");
    const original = type.definition.source;
    expect(original).toEqual({ kind: "ifc", entity: "IfcBuildingElementProxy", typeName: "Thing", boundingBoxGeometry: true });
    const source: PartTypeDefinition["source"] = { kind: "ifc", entity: "IfcPlate", typeName: "Thing", boundingBoxGeometry: true };
    for (const provenance of [original, source,
      { ...source, entity: "IfcDoor", exportClass: { occurrence: "DOOR", type: "DOOR" } },
      { ...source, exportClass: { occurrence: "INVALID", type: "INVALID" } },
    ]) {
      const modified = { ...type, definition: { ...type.definition, source: provenance } };
      const out = exportIfc({ model: { ...model, elements: { ...model.elements, [type.id]: modified } }, project, timeStamp });
      expect(readIfcSource(out.text, opts).products.find((p) => p.tag === "T-1")?.entity).toBe("IfcBuildingElementProxy");
    }
  });
});
