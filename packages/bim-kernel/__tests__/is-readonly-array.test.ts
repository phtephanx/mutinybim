/** @jest-environment node */
import { isReadonlyArray } from "../src/is-readonly-array";
import { materialLayerSetRowProblems } from "../src/materials/contract";
import type { MaterialLayer } from "../src/types";

test("a readonly list retains its element type after an array check", () => {
  const layers: readonly MaterialLayer[] = Object.freeze([{ materialId: "panel", thicknessMm: 12 }]);
  if (!isReadonlyArray(layers)) throw new Error("Expected an array");
  expect(layers.map(layer => layer.thicknessMm)).toEqual([12]);
  // @ts-expect-error A misspelled property must still be a type error.
  layers.map(layer => layer.thicknessMM);
});

test("material validation checks the container and each row", () => {
  const layer = { materialId: "panel", thicknessMm: 12 };
  const layers = Object.freeze([layer]);
  expect(materialLayerSetRowProblems([{ id: "wall", layers }])).toEqual([]);
  expect(materialLayerSetRowProblems([{ id: "wall", layers: [{ ...layer, thicknessMm: -1 }] }]))
    .toEqual(["material layer set wall layer 1 thicknessMm must be >= 0"]);
  // @ts-expect-error Simulate an add-on passing an array-like object.
  expect(materialLayerSetRowProblems([{ id: "wall", layers: { 0: layer, length: 1 } }]))
    .toEqual(["material layer set wall has no layers"]);
});

test("missing add-on rows produce diagnostics and do not hide later invalid layers", () => {
  const layers = new Array<MaterialLayer>(3);
  // @ts-expect-error Simulate a missing row from a JSON add-on alongside a sparse entry.
  layers[1] = null;
  layers[2] = { materialId: "panel", thicknessMm: -1 };
  // @ts-expect-error An add-on may also pass a missing set.
  expect(materialLayerSetRowProblems([null, { id: "wall", layers }])).toEqual([
    "material layer set has no id",
    "material layer set wall layer 1 must be a record",
    "material layer set wall layer 2 must be a record",
    "material layer set wall layer 3 thicknessMm must be >= 0",
  ]);
});
