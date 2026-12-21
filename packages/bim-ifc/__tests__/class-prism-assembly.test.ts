/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { withUpgradePolicy } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { danglingReferences, exportIfc, readStep, type StepToken } from "../src";

it("writes a turned assembly and its two embedded rods once in the product frame", () => {
  const m = twoLevels("plate-prisms");
  withUpgradePolicy(() => true, () => m.ok({
    type: "create_element", elementId: "plate", levelId: "L1", kind: "component",
    category: "anchorage", classId: "struct.anchor_assembly", baseOffsetMm: 175,
    placement: { kind: "point", position: { x: 4000, y: 8500 }, rotationDeg: 90 },
    size: { widthMm: 400, depthMm: 300 },
    values: {
      mark: "BP1", "struct.plate_thickness_mm": 25, "struct.plate_hole_diameter_mm": 22,
      "struct.rod_diameter_mm": 20, "struct.rod_length_mm": 450, "struct.rod_embedment_mm": 300,
      "struct.rod_count": 2, "struct.rod_coordinates": "[[-125,0],[125,0]]",
    },
  }));
  const out = exportIfc({ model: m.head, project: { id: "plate-test", name: "Assembly" }, timeStamp: "2026-12-02T00:00:00" });
  const step = readStep(out.text);
  expect(danglingReferences(step)).toEqual([]);
  const at = (t: StepToken | undefined) => {
    if (t?.kind !== "ref") throw new Error("Missing STEP reference");
    const entity = step.entities.get(t.id);
    if (!entity) throw new Error("Unresolved STEP reference");
    return entity;
  };
  const list = (t: StepToken | undefined) => t?.kind === "list" ? t.items : [];
  const point = (t: StepToken | undefined) => list(at(t).args[0]).map(q => q.kind === "number" ? Math.round(q.value) : NaN);
  const plate = [...step.entities.values()].find(e => e.type === "IFCPLATE");
  const axis = at(at(plate?.args[5]).args[1]);
  expect(point(axis.args[0])).toEqual([4000, 8500, 175]);
  expect(point(axis.args[2])).toEqual([0, 1, 0]);
  const representation = at(list(at(plate?.args[6]).args[2])[0]);
  const solids = list(representation.args[3]).map(at);
  expect(solids.map(s => s.args[3]?.kind === "number" ? s.args[3].value : null)).toEqual([25, 450, 450]);
  expect(solids.map(s => point(at(s.args[1]).args[0])[2])).toEqual([0, -300, -300]);
  const xs = solids.map(s => list(at(at(s.args[0]).args[2]).args[0]).map(t => point(t)[0] ?? NaN));
  expect(xs.map(x => [Math.min(...x), Math.max(...x)])).toEqual([[-200, 200], [-135, -115], [115, 135]]);
});
