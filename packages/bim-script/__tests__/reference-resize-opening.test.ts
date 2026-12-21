/** @jest-environment node */
import { searchReference } from "../src";

it.each([
  ["metric window width", "building.window"],
  ["window height", "building.window"],
  ["resize an existing window", "building.resizeOpening"],
  ["change door width", "building.resizeOpening"],
  ["set opening size", "building.resizeOpening"],
])("separates opening edits from placement for %s", (query, expected) => {
  expect(searchReference(query, 1)[0]?.name).toBe(expected);
});
