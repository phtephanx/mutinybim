// Idea 180: the kit reads fire ratings as durations through units.duration.
import { units } from "../src";

describe("units.duration (idea 180)", () => {
  it("reads a written rating as minutes and keeps the text", () => {
    expect(units.duration("1-hour")).toEqual({ s: "minutes", minutes: 60, source: "1-hour", unit: "h" });
    expect(units.duration("90")).toEqual({ s: "no_unit", number: 90, source: "90" });
  });

  it("reads 60 min and 1 h as the same minutes", () => {
    expect(units.duration("60 min")).toMatchObject({ s: "minutes", minutes: 60 });
    expect(units.duration("1 h")).toMatchObject({ s: "minutes", minutes: 60 });
  });
});
