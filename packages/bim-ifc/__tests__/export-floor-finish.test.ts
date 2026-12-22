/** @jest-environment node */
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { exported, ofType, ref, text } from "./a13a-ifc-support";

test("a turned floor sample has a surface at its placement without an invented thickness", () => {
  const m = twoLevels("finish-sample");
  m.ok({
    type: "create_element", elementId: "sample", levelId: "L1", kind: "component", category: "floor_finish",
    label: "Sample", placement: { kind: "point", position: { x: 1200, y: 3200 }, rotationDeg: 90 },
    size: { widthMm: 1800, depthMm: 1200 },
  });
  const { file } = exported(m.head);
  const products = ofType(file, "IFCCOVERING");
  expect(products).toHaveLength(1);
  expect(text(products[0], 8)).toBe("FLOORING");
  expect(ref(products[0]!, 6)).toBeGreaterThan(0);
  const faces = ofType(file, "IFCTRIANGULATEDFACESET");
  expect(faces).toHaveLength(1);
  expect(text(faces[0], 2)).toBe("F");
  const points = file.entities.get(ref(faces[0]!, 0))?.args[0];
  if (points?.kind !== "list") throw new Error("Missing finish surface");
  expect(points.items.map(row => row.kind === "list" && row.items.map(v => v.kind === "number" && v.value))).toEqual([
    [-900, -600, 0], [900, -600, 0], [900, 600, 0], [-900, 600, 0],
  ]);
  expect(ofType(file, "IFCEXTRUDEDAREASOLID")).toHaveLength(0);
});
