/**
 * @jest-environment node
 *
 * A generic part that came from an IFC file is written back as the entity it
 * was (an IfcPlate stays an IfcPlate). That held only while the part's class
 * was the built-in generic model itself: classed as a child of it with no IFC
 * entity of its own (the Structural add-on's `struct.framing_part`, for a
 * frame piece drawn as a part), the same plate was written as an
 * IfcBuildingElementProxy. A child written as the same bare proxy writes as
 * the parent does, and names its own class in MutinyBIM_Element. The class
 * is export only: nothing from a file comes in as structure by guessing.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { activeClassRegistry, buildClassIndex, elementViewCategory, executeCommand, landImport, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readIfcSource, resolveIfcClass } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

installFirstPartyAddOns();

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "class", sourceId: "v1", label: "Class check", disciplines: ["architecture"] };
const project = { id: "sheets", name: "Sheet controls" };
const timeStamp = "2026-12-01T00:00:00";
const CLASS = "struct.framing_part";

function importedPlate(): { model: ModelState; partId: string } {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  const body = t.body([t.extrude(t.rect(200, 100), 3000)]);
  t.product("Level 1", "IFCPLATE", "Cap plate", [1000, 2000, 0], body, ".SHEET.", { tag: "T-1" });
  const plan = importIfc(t.text(), opts);
  expect(plan.report.converted).toBe(1);
  const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
  const part = Object.values(model.elements).find((e) => e.kind === "part");
  if (!part) throw new Error("Expected the plate to land as a part");
  return { model, partId: part.id };
}

function written(model: ModelState) {
  const out = exportIfc({ model, project, timeStamp });
  const product = readIfcSource(out.text, opts).products.find((p) => p.tag === "T-1");
  return { text: out.text, entity: product?.entity, predefinedType: product?.predefinedType };
}

describe("a generic part classed under the generic model keeps the IFC entity it came in as", () => {
  it("no product of a file comes in as a framing part: an imported proxy is the generic model it was", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const body = t.body([t.extrude(t.rect(200, 100), 3000)]);
    t.product("Level 1", "IFCBUILDINGELEMENTPROXY", "Thing", [1000, 2000, 0], body, "$", { tag: "T-1" });
    const plan = importIfc(t.text(), opts);
    expect(plan.report.converted).toBe(1);
    expect(plan.report.classes.map((c) => c.classId)).toEqual(["gen.generic_model"]);
    const model = withUpgradePolicy(() => true, () => landImport(opts.model, plan.records)).model;
    const part = Object.values(model.elements).find((e) => e.kind === "part");
    expect(part && "classId" in part ? part.classId : undefined).toBeUndefined();
    expect(elementViewCategory(model.elements, part!)).not.toBe("structure");
  });

  it("writes an imported plate as an IfcPlate before and after it is classed as a structural framing part", () => {
    const { model, partId } = importedPlate();
    expect(written(model)).toMatchObject({ entity: "IfcPlate", predefinedType: "SHEET" });

    const res = withUpgradePolicy(() => true, () => executeCommand(model, { type: "set_element_class", elementIds: [partId], classId: CLASS }));
    if (!res.ok) throw new Error(res.error.message);
    const classed = written(res.model);
    expect(classed).toMatchObject({ entity: "IfcPlate", predefinedType: "SHEET" });
    expect(classed.text).not.toContain("IFCBUILDINGELEMENTPROXY(");
    // The subclass is named for a reader that knows it.
    expect(classed.text).toContain(`'${CLASS}'`);

    const part = res.model.elements[partId]!;
    const type = part.kind === "part" ? res.model.elements[part.typeId] : null;
    if (type?.kind !== "part_type") throw new Error("Expected the plate's part type");
    const registry = activeClassRegistry();
    expect(resolveIfcClass(registry, buildClassIndex(registry, res.model), part, type.definition)).toMatchObject({ classId: CLASS, entity: "IfcPlate", predefinedType: "SHEET", note: null });
  });

  it("a part drawn here, with no IFC source, is still the proxy a generic model writes as", () => {
    const { model, partId } = importedPlate();
    const part = model.elements[partId]!;
    const type = part.kind === "part" ? model.elements[part.typeId] : null;
    if (part.kind !== "part" || type?.kind !== "part_type") throw new Error("Expected the plate and its part type");
    const drawn = { ...type, definition: { ...type.definition, source: { kind: "script" as const } } };
    const elements = { ...model.elements, [type.id]: drawn, [partId]: { ...part, classId: CLASS } };
    const registry = activeClassRegistry();
    const next = { ...model, elements } as ModelState;
    expect(resolveIfcClass(registry, buildClassIndex(registry, next), elements[partId]!, drawn.definition)).toMatchObject({ classId: CLASS, entity: "IfcBuildingElementProxy" });
  });
});
