/**
 * @jest-environment node
 *
 * `withLineTop` / `withLineBase` replace a line placement's top or base and
 * nothing else. The editor's Top and Base fields and the script kit's
 * `building.setWallTop` / `building.setWallBase` build their
 * `set_element_placement` from them, so the two callers can't disagree on
 * what a new top or base leaves behind.
 */
import { asElementId, withLineBase, withLineTop, withoutLineTop, type LinePlacement } from "../src";

const L1 = asElementId("L1");
const L2 = asElementId("L2");
const line: LinePlacement = {
  kind: "line",
  levelId: L1,
  start: { x: 0, y: 0 },
  end: { x: 6000, y: 0 },
  startOffsetMm: 100,
  endOffsetMm: 300,
  lateral: "left",
  vertical: "bottom",
  rollDeg: 2,
  topLevelId: L2,
  topOffsetMm: -254,
};
const unchanged = { kind: "line", levelId: L1, start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, lateral: "left", vertical: "bottom", rollDeg: 2 };

describe("withLineTop", () => {
  it("swaps a level top for a surface top, keeping the base and the line", () => {
    expect(withLineTop(line, { surface: { to: "structure", offsetMm: -25 } })).toEqual({ ...unchanged, startOffsetMm: 100, endOffsetMm: 300, topSurface: { to: "structure", offsetMm: -25 } });
  });

  it("swaps a surface top for a level top; a zero offset is left out", () => {
    const bound = withLineTop({ ...line, baseSurface: { to: "floor" } }, { surface: { to: "roof" } });
    expect(withLineTop(bound, { topLevelId: L2, offsetMm: -203.2 })).toEqual({ ...unchanged, startOffsetMm: 100, endOffsetMm: 300, baseSurface: { to: "floor" }, topLevelId: L2, topOffsetMm: -203.2 });
    expect(withLineTop(bound, { topLevelId: L2, offsetMm: 0 })).toEqual({ ...unchanged, startOffsetMm: 100, endOffsetMm: 300, baseSurface: { to: "floor" }, topLevelId: L2 });
  });

  it("takes the top away for a set height", () => {
    expect(withoutLineTop({ ...line, topSurface: { to: "ceiling" } })).toEqual({ ...unchanged, startOffsetMm: 100, endOffsetMm: 300 });
  });

  it("leaves the placement it was given alone", () => {
    const copy = JSON.parse(JSON.stringify(line)) as LinePlacement;
    withLineTop(line, { surface: { to: "structure" } });
    withLineBase(line, { offsetMm: 0 });
    expect(line).toEqual(copy);
  });
});

describe("withLineBase", () => {
  it("an offset sets both ends and drops a surface base; the top stays", () => {
    expect(withLineBase({ ...line, baseSurface: { to: "floor", offsetMm: 10 } }, { offsetMm: 50.8 })).toEqual({ ...unchanged, startOffsetMm: 50.8, endOffsetMm: 50.8, topLevelId: L2, topOffsetMm: -254 });
  });

  it("a surface base keeps the stored end offsets (the surface works them out) and the top", () => {
    expect(withLineBase(line, { surface: { to: "floor" } })).toEqual({ ...unchanged, startOffsetMm: 100, endOffsetMm: 300, topLevelId: L2, topOffsetMm: -254, baseSurface: { to: "floor" } });
  });
});
