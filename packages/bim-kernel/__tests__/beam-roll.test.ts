/** @jest-environment node */
import { lineCentreline, rolledBeamLoft } from "../src";
import { twoLevels } from "./a13a-fixtures";

it("rotates a plumb end about the rising line, preserving the end heights and sweep vector", () => {
  const m = twoLevels("beam-roll");
  const line = { kind: "line", start: { x: 100, y: 50 }, end: { x: 900, y: 50 } };
  m.ok({ type: "create_element", elementId: "b", kind: "beam", levelId: "L1", placement: line, size: { widthMm: 100, depthMm: 200 } });
  const roll = (rollDeg: number) => {
    m.ok({ type: "set_element_placement", elementId: "b", placement: {
      ...line, levelId: "L1", startOffsetMm: 100, endOffsetMm: 700, vertical: "top", lateral: "center", rollDeg,
    } });
    const el = m.head.elements.b;
    if (el?.kind !== "beam") throw new Error("Missing beam");
    return rolledBeamLoft(el, { elements: m.head.elements, floorMm: 2000 });
  };
  // Turning left by +90° around (0.8, 0, 0.6) sends the left half-width
  // to (-30, 0, 40). Both end rings stay centred on the same top line.
  const loft = roll(90)!;
  const rounded = (ring: typeof loft.r0) => ring.map(q => [q.x, q.y, q.z].map(Math.round));
  expect(rounded(loft.r0)).toEqual(expect.arrayContaining([[70, 50, 2140], [130, 50, 2060]]));
  expect(rounded(loft.r1)).toEqual(expect.arrayContaining([[870, 50, 2740], [930, 50, 2660]]));
  expect(roll(-360)).toBeNull();
});

it("places the top-left corner on a rising line and displaces the centre along the plan axis", () => {
  const m = twoLevels("beam-roll-left");
  const line = { kind: "line", start: { x: 100, y: 50 }, end: { x: 900, y: 50 } } as const;
  m.ok({ type: "create_element", elementId: "b", kind: "beam", levelId: "L1", placement: line, size: { widthMm: 100, depthMm: 200 } });
  m.ok({ type: "set_element_placement", elementId: "b", placement: {
    ...line, levelId: "L1", startOffsetMm: 100, endOffsetMm: 700, vertical: "top", lateral: "left", rollDeg: 90,
  } });
  const el = m.head.elements.b;
  if (el?.kind !== "beam" || el.placement?.kind !== "line") throw new Error("Missing beam");
  const loft = rolledBeamLoft(el, { elements: m.head.elements, floorMm: 0 })!;
  // Left and up rotate to (-0.6,0,0.8) and (0.48,-0.8,0.36) about (0.8,0,0.6).
  const rounded = (q: { x: number; y: number; z: number }) => [q.x, q.y, q.z].map(Math.round);
  expect(loft.r0.map(rounded)).toEqual([[64, 210, -52], [4, 210, 28], [100, 50, 100], [160, 50, 20]]);
  expect(rounded(loft.r1[2]!)).toEqual([900, 50, 700]);
  const centre = lineCentreline(el.placement, 100, 200);
  expect(rounded(centre.start)).toEqual([82, 130, 24]);
  expect(rounded(centre.end)).toEqual([882, 130, 624]);
});
