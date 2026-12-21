/** @jest-environment node */
import { boxConvex } from "@permitzip/bim-lint";
import { linkedMoveBounds, slideContactInterval } from "@permitzip/bim-moves";

test.each([0, 10_000_000])("G-440 crosses a post between clear endpoints at offset %i", (offset) => {
  const box = (lo: number, hi: number) => boxConvex({
    min: { x: offset + lo, y: 0, z: 0 }, max: { x: offset + hi, y: 10, z: 10 },
  });
  const post = box(1640, 1760);
  const axis = { x: 1, y: 0, z: 0 };
  expect(slideContactInterval(box(100, 500), post, axis, 2000)).toEqual([1140, 1660]);
  expect(slideContactInterval(box(100, 500), post, axis, 1140)).toEqual([1140, 1140]);
  expect(slideContactInterval(box(100, 500), post, axis, 1139)).toBeNull();
  expect(slideContactInterval(box(2100, 2500), post, { ...axis, x: -1 }, 2000)).toEqual([340, 860]);
});

test("only a complete inventory can attest that a link is empty", () => {
  const link = { modelId: "arch", version: "v7", elements: [] };
  expect(linkedMoveBounds([])).toMatchObject([{ id: "$linked-inventory" }]);
  expect(linkedMoveBounds([link], true)).toEqual([{ id: "arch/$unloaded", revision: "v7" }]);
  expect(linkedMoveBounds([{ ...link, verifiedEmpty: true }], true)).toEqual([{ id: "arch", revision: "v7", emptySource: true }]);
});

test("a missing convex point set cannot be read as a clear slide", () => {
  const block = boxConvex({ min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } });
  const empty = { ...block, points: [] };
  const axis = { x: 1, y: 0, z: 0 };
  expect(() => slideContactInterval(empty, block, axis, 100)).toThrow(RangeError);
  expect(() => slideContactInterval(block, empty, axis, 100)).toThrow(RangeError);
});
