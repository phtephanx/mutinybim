// Idea 180: ratings written as durations read into minutes, keeping the text as written.
import { readDurationText } from "@permitzip/bim-units";

describe("readDurationText (idea 180)", () => {
  it("reads minutes and hours, written the ways ratings are written, and keeps the text", () => {
    expect(readDurationText("60 min")).toEqual({ s: "minutes", minutes: 60, source: "60 min", unit: "min" });
    expect(readDurationText("1 h")).toEqual({ s: "minutes", minutes: 60, source: "1 h", unit: "h" });
    expect(readDurationText(" 1-hour ")).toEqual({ s: "minutes", minutes: 60, source: " 1-hour ", unit: "h" });
    expect(readDurationText("1-1/2 hr")).toMatchObject({ s: "minutes", minutes: 90 });
    expect(readDurationText("1 1/2 hours")).toMatchObject({ s: "minutes", minutes: 90 });
    expect(readDurationText("90-minute")).toMatchObject({ s: "minutes", minutes: 90, unit: "min" });
    expect(readDurationText(".5 hr")).toEqual({ s: "minutes", minutes: 30, source: ".5 hr", unit: "h" });
    expect(readDurationText(".75-hour")).toMatchObject({ s: "minutes", minutes: 45 });
    expect(readDurationText(".75")).toEqual({ s: "no_unit", number: 0.75, source: ".75" });
    expect(readDurationText(". hr").s).toBe("unreadable");
    expect(readDurationText("2HR")).toMatchObject({ s: "minutes", minutes: 120 });
    expect(readDurationText("3/4 hr")).toMatchObject({ s: "minutes", minutes: 45 });
  });

  it("never guesses the unit of a bare number, and never reads unknown as zero", () => {
    expect(readDurationText("90")).toEqual({ s: "no_unit", number: 90, source: "90" });
    expect(readDurationText(2)).toEqual({ s: "no_unit", number: 2, source: "2" });
    expect(readDurationText("")).toEqual({ s: "blank" });
    expect(readDurationText(undefined)).toEqual({ s: "blank" });
    expect(readDurationText("rated")).toEqual({ s: "unreadable", source: "rated" });
    expect(readDurationText("1 m")).toEqual({ s: "unreadable", source: "1 m" });
    expect(readDurationText("1/0 h")).toEqual({ s: "unreadable", source: "1/0 h" });
  });

  it("rejects structured cells and underflow without inventing a zero-minute rating", () => {
    expect(readDurationText({ toString: "1 hour" }).s).toBe("unreadable");
    expect(readDurationText(Object.create(null)).s).toBe("unreadable");
    expect(readDurationText("0." + "0".repeat(350) + "1 h").s).toBe("unreadable");
    expect(readDurationText("0 min")).toMatchObject({ s: "minutes", minutes: 0 });
  });

  it("rejects incomplete or overflowing durations", () => {
    for (const text of ["60-", "1.5 1/2 hr", "9".repeat(307) + " hours", "1/" + "9".repeat(310) + " min"]) {
      expect(readDurationText(text)).toEqual({ s: "unreadable", source: text });
    }
  });
});
