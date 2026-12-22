// SPDX-License-Identifier: Apache-2.0
import { signedPolygonArea, uncoveredPolygonPieces } from "../src/drawing/polygon-clip";

const box = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

it("covers only the remaining area including when cuts share edges", () => {
  const shell = box(0, 0, 10, 10);
  expect(uncoveredPolygonPieces(shell, [box(0, 0, 6, 10), box(6, 0, 4, 10)])).toEqual([]);
  expect(uncoveredPolygonPieces(shell, [box(0, 0, 2, 10), box(3, 0, 7, 10).reverse()])).toEqual([box(2, 0, 1, 10)]);
  const triangle = [{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 5, y: 9 }];
  const pieces = uncoveredPolygonPieces(shell.reverse(), [triangle]);
  expect(pieces?.every((p) => signedPolygonArea(p) > 0)).toBe(true);
  expect(pieces?.reduce((sum, p) => sum + signedPolygonArea(p), 0)).toBeCloseTo(68);
});

it("rejects overlapping cuts and exterior pieces even if their nominal areas fit", () => {
  const shell = box(0, 0, 10, 10);
  expect(uncoveredPolygonPieces(shell, [box(0, 0, 6, 5), box(4, 0, 6, 5)])).toBeNull();
  expect(uncoveredPolygonPieces(shell, [box(8, 1, 3, 2)])).toBeNull();
});
