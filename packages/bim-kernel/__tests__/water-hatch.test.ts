import { waterHatchSegments } from "../src/drawing/views";

const rect = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

it("clips the ends of dashes that cross narrow openings, in either winding", () => {
  const outline = rect(0, 0, 600, 900);
  const hole = rect(210, 400, 70, 400);
  const row = (holes: Array<typeof outline>) => waterHatchSegments(outline, holes, 100)
    .filter(([a]) => a.y === 600).map(([a, b]) => [a.x, b.x]);
  expect(row([])).toEqual([[0, 300]]);
  expect(row([hole])).toEqual([[0, 210]]);
  expect(row([hole.reverse()])).toEqual([[0, 210]]);
});

it("omits the whole pattern on oversized or excessively narrow sites", () => {
  expect(waterHatchSegments(rect(0, 0, 45_000, 12_000), [], 100)).toEqual([]);
  expect(waterHatchSegments(rect(0, 0, 1, 1e8), [], 100)).toEqual([]);
});
