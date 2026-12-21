/**
 * @jest-environment node
 *
 * A plain Showcase (`npm run demo`) export writes its walls' and slabs' layer sets without a new warning: the
 * model's own walls with a layer set and no exterior side write the set alone, and G-917's walls and slab, which
 * came in from an IFC file, write theirs with a usage and read back with their layers.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, asRevision, landImport, layerSetOf, materialIn, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc } from "../src";

const PROJECT = { id: "4d2e8a61-9b3c-4f17-a5d0-6c1b7e3f2a94", name: "Synthetic showcase layers" };
const empty = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

it("adds no layer warning to a Showcase export, and G-917's layers come back", () => {
  const model = createShowcaseDemoModel("showcase-layers-export");
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-18T00:00:00" });
  expect(out.report.warnings.filter((w) => w.includes("Material layers"))).toEqual([]);
  const usages = out.text.match(/IFCMATERIALLAYERSETUSAGE\(/g)?.length ?? 0;
  expect(usages).toBeGreaterThanOrEqual(3);
  // The model's own layered walls with no exterior side still write their sets, without a usage.
  expect(out.text.match(/IFCRELASSOCIATESMATERIAL\(/g)?.length ?? 0).toBeGreaterThan(usages);
  const back = landImport(empty(), importIfc(out.text, { model: empty(), referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["architecture"] }).records).model;
  const brick = Object.values(back.elements).filter((e) => {
    const set = layerSetOf(back.elements, e);
    return set?.name === "Brick cavity wall 300";
  });
  expect(brick).toHaveLength(2);
  const set = layerSetOf(back.elements, brick[0]!);
  expect(set?.layers.map((l) => [materialIn(back.elements, l.materialId)?.name, l.thicknessMm])).toEqual([["Facing brick", 102.5], ["Ventilated cavity", 50], ["Mineral wool batt", 100], ["Concrete block", 47.5]]);
});
