/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, landImport, measureElement, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { exportIfc, importIfc } from "../src";

it("keeps rectangular and circular pedestal volumes from the IFC solid without custom properties", () => {
  const m = twoLevels("pedestal-quantity");
  for (const [i, shape] of ["rectangular", "round"].entries()) {
    m.ok({
      type: "create_element", kind: "component", elementId: shape, category: "pedestal", classId: "struct.pedestal",
      levelId: "L1", placement: { kind: "point", position: { x: 2000 * i, y: 0 }, rotationDeg: 30 }, baseOffsetMm: -750,
      size: { widthMm: 600, depthMm: i ? 600 : 400 }, values: { mark: shape, "struct.pedestal_shape": shape, "struct.pedestal_height_mm": 750 },
    });
  }
  const { text } = exportIfc({ model: m.head, project: { id: "synthetic-piers", name: "Piers" }, timeStamp: "2026-12-02T00:00:00" });
  const geometryOnly = text.split("\n").filter(line => !line.includes("=IFCRELDEFINESBYPROPERTIES(")).join("\n");
  expect(geometryOnly).not.toBe(text);
  const model: ModelState = { modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const imported = importIfc(geometryOnly, { model, sourceId: "rt", referenceId: "ref", sourceKey: "rt", label: "Piers", disciplines: ["structure"] });
  const { elements } = withUpgradePolicy(() => true, () => landImport(model, imported.records)).model;
  const piers = Object.values(elements).filter(el => el.kind === "component");
  expect(piers).toHaveLength(2);
  for (const [name, volume] of [["rectangular", 0.6 * 0.4 * 0.75], ["round", Math.PI * 0.3 ** 2 * 0.75]] as const) {
    const pier = piers.find(p => p.values?.mark === name);
    expect(pier).toMatchObject({ classId: "struct.pedestal", category: "pedestal", placement: { offsetMm: -750 }, values: { "struct.pedestal_shape": name } });
    expect(measureElement(elements, pier!)?.values["qto.volume"]).toBeCloseTo(volume, 8);
  }
});
