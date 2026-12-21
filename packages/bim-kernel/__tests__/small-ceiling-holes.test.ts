// SPDX-License-Identifier: Apache-2.0
import { asElementId, ceilingHeightAt } from "../src";
import { checkCeilingHole } from "../src/ceilings/outline";
import { outlineFault } from "../src/spaces/space-geometry";
import { twoLevels } from "./a13a-fixtures";

const room = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }];
const circle = (diameter: number, x = 500) => Array.from({ length: 16 }, (_, i) => ({
  x: x + diameter / 2 * Math.cos(i * Math.PI / 8),
  y: 500 + diameter / 2 * Math.sin(i * Math.PI / 8),
}));
const board = { ceilingId: "board", levelId: "L1", heightMm: 2600, outline: room };

it("accepts small openings on creation and edit and keeps them through an outline edit", () => {
  const m = twoLevels("small-holes");
  const height = (x: number) => ceilingHeightAt(m.head.elements, asElementId("L1"), { x, y: 500 })?.heightMm;
  m.ok({ type: "create_ceiling", ceilings: [{ ...board, holes: [circle(40)] }] });
  expect(height(500)).toBeUndefined();
  expect(height(525)).toBe(2600);
  m.ok({ type: "edit_ceiling", ceilingId: "board", holes: [circle(65), circle(90, 900)] });
  m.ok({ type: "edit_ceiling", ceilingId: "board", outline: room.map(({ x, y }) => ({ x: x * 2, y })) });
  expect(height(525)).toBeUndefined();
  expect(height(940)).toBeUndefined();
  expect(height(950)).toBe(2600);
  m.ok({ type: "edit_ceiling", ceilingId: "board", holes: null });
  expect(height(500)).toBe(2600);
});

it("keeps room and outer ceiling minimums, rejecting invalid or misplaced holes", () => {
  const m = twoLevels("invalid-holes");
  expect(outlineFault(circle(90))).toBe("too_small");
  expect(m.refused({ type: "create_ceiling", ceilings: [{ ...board, outline: circle(90) }] })).toMatch(/almost nothing/);
  m.ok({ type: "create_ceiling", ceilings: [board] });
  expect(m.refused({ type: "edit_ceiling", ceilingId: "board", holes: [circle(65, 10)] })).toMatch(/inside/);
  expect(checkCeilingHole([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }], room).fault).toBe("too_small");
  expect(checkCeilingHole([room[0]!, room[2]!, room[1]!, room[3]!], room).fault).toBe("crosses_itself");
});
