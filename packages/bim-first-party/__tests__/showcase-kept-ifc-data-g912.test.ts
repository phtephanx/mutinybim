/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-912: a partition that came in from an IFC file, converted to a native wall, keeps every property set and
 * quantity set the file gave it, and the sheet's table is read from them.
 */
import { keptSetsCurrent, keptSetsOf, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { KEPT_IFC_DATA_SHOWCASE_SHEET, KEPT_IFC_DATA_WALL_ID } from "../src/seed/showcase-kept-ifc-data";

const model: ModelState = createShowcaseDemoModel("showcase-g912");

it("lands the imported partition as a native wall that keeps its file's sets, its quantities still current", () => {
  const wall = model.elements[KEPT_IFC_DATA_WALL_ID];
  expect(wall?.kind).toBe("wall");
  if (!wall) throw new Error("no wall");
  expect(Reflect.get(wall, "provenance")).toMatchObject({ ifcGlobalId: "2kEpT0dQX3x8vUa1Lr5wQe", source: "showcase-ifc-partition" });
  expect(keptSetsOf(wall, model.elements).map((s) => [s.name, s.kind, s.properties.length])).toEqual([
    ["Pset_ManufacturerTypeInformation", "properties", 2],
    ["Pset_WallCommon", "properties", 3],
    ["Pset_FieldData", "properties", 5],
    ["Qto_WallBaseQuantities", "quantities", 5],
  ]);
  expect(keptSetsCurrent(wall, model.elements)).toBe(true);
});

it("puts G-912 in the sheet list with the table of the wall's kept data on it", () => {
  const sheet = model.elements[KEPT_IFC_DATA_SHOWCASE_SHEET];
  expect(sheet).toMatchObject({ kind: "sheet", number: "G-912" });
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && Reflect.get(e, "number") === "G-912")).toHaveLength(1);
  const table = model.elements["view-g912-kept-ifc-data"];
  const rows = Reflect.get(Reflect.get(Reflect.get(Reflect.get(table ?? {}, "props") ?? {}, "scheduleV2") ?? {}, "source") ?? {}, "rows") as Record<string, string>[];
  expect(rows).toHaveLength(15);
  expect(rows).toContainEqual({ set: "Pset_FieldData", kind: "Property set", property: "TransmissionLoss", form: "Table", value: "125 Hz → 36; 500 Hz → 48; 2000 Hz → 56" });
  expect(rows).toContainEqual({ set: "Pset_FieldData", kind: "Property set", property: "InstallTolerance", form: "Range", value: "-3 to 3 mm" });
  expect(rows).toContainEqual({ set: "Qto_WallBaseQuantities", kind: "Quantity set", property: "NetSideArea", form: "Quantity (area)", value: "11.148 m2" });
});

it("leaves the model valid", () => {
  const issues = validateModel(model).filter((i) => i.elementIds?.some((id) => id === KEPT_IFC_DATA_WALL_ID || id.includes("g912")));
  expect(issues).toEqual([]);
});
