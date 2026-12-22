/** @jest-environment node */
import { rigidPlanTurnDeg, vec } from "../geometry";

describe("a signed rigid plan turn", () => {
  const origin = { before: vec(0, 0), after: vec(30, -11) };
  const x = { before: vec(1000, 0), after: vec(30, 989) };
  const y = { before: vec(0, 1000), after: vec(-970, -11) };
  it("measures translated turns and handles an exact half-turn", () => {
    expect(rigidPlanTurnDeg([origin, x, y], 0.05)).toBe(90);
    expect(rigidPlanTurnDeg([origin, { ...x, after: vec(-970, -11) }], 0.05)).toBe(180);
    expect(rigidPlanTurnDeg([x, origin, y], 0.05)).toBeCloseTo(90);
  });
  it("rejects missing direction, a reflection and a small length change", () => {
    expect(rigidPlanTurnDeg([origin, origin], 0.05)).toBeNull();
    expect(rigidPlanTurnDeg([origin, x, { ...y, after: vec(1030, -11) }], 0.05)).toBeNull();
    expect(rigidPlanTurnDeg([origin, { ...x, after: vec(30, 989.2) }], 0.05)).toBeNull();
  });
});
