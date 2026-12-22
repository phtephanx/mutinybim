import { isReadonlyArray } from "@permitzip/bim-kernel";

it("keeps declared row types when checking a readonly script input", () => {
  const rows: readonly { elementId: string }[] = Object.freeze([{ elementId: "wall-1" }]);
  if (!isReadonlyArray(rows)) throw new Error("Expected an array");
  expect(rows.map(row => row.elementId)).toEqual(["wall-1"]);
  // @ts-expect-error The array check must not let a misspelled field compile.
  rows.map(row => row.elementID);
});

it("checks the container without assuming a shape for unknown rows", () => {
  expect(isReadonlyArray({ length: 1, 0: "wall-1" })).toBe(false);
  expect(isReadonlyArray(null)).toBe(false);
  const input: unknown = [1];
  if (!isReadonlyArray(input)) throw new Error("Expected an array");
  // @ts-expect-error Unknown entries still need their own check.
  input.map(row => row.elementId);
});
