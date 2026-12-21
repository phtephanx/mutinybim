/**
 * @jest-environment node
 *
 * Furniture in an IFC file converts (#851). An IfcFurnishingElement lands on the class `arch.component`, which gave
 * the component rule no category, so the rule refused every one with "Components doesn't say which kind of
 * component it is". The class now imports as furniture unless something more specific says otherwise.
 *
 * Fails on main: the table stays on the linked model.
 */
import { importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Furniture", disciplines: ["architecture"] };

describe("furniture in an IFC file (#851)", () => {
  it("converts as a furniture component, where the file has it", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const top = f.body([f.extrude(f.rect(1800, 900), 750)]);
    f.product("Level 1", "IFCFURNISHINGELEMENT", "Table", [4000, 2000, 0], top, "", { tag: "T-1", objectType: "1800 x 900" });
    const plan = importIfc(f.text(), opts);
    expect(plan.report.classes.find((c) => c.classId === "arch.component")).toMatchObject({ converted: 1, linked: [] });
    const table = plan.records.find((r) => r.kind === "component");
    expect(table).toMatchObject({ kind: "component", category: "furniture", values: { mark: "T-1" }, placement: { kind: "point", position: { x: 4000, y: 2000 } } });
  });

  it("still leaves a footing a footing", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const pad = f.body([f.extrude(f.rect(1500, 1500), 400)]);
    f.product("Level 1", "IFCFOOTING", "Pad", [0, 0, -400], pad, ".PAD_FOOTING.", { tag: "F-1" });
    const plan = importIfc(f.text(), { ...opts, disciplines: ["architecture", "structure"] });
    expect(plan.records.filter((r) => r.kind === "component").map((r) => (r.kind === "component" ? r.category : null))).toEqual(["footing"]);
  });
});
