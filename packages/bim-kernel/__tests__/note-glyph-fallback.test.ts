// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A size prints with fraction characters (`15⅞"`). The sheet font has ¼ ½ ¾ and not the eighths or
 * thirds, so diagram text printed `15?"`. A fraction the font lacks prints as plain digits
 * (`15-7/8"`), measured as what it prints; a note a person types is still refused the character.
 */
import { advance, fractionFallback, layoutNote, printable, sizeLabel, textWidth, unsupportedCharacters } from "../src";

const IN = 25.4;

function printed(text: string): string {
  const layout = layoutNote([{ runs: [{ text }] }], { width: 200, height: null });
  return layout.lines.map((l) => l.pieces.map((p) => p.text).join("")).join("\n");
}

describe("fractions the sheet font has no glyph for", () => {
  it("print as plain digits, with a hyphen after a whole number", () => {
    expect(printed('15⅞"')).toBe('15-7/8"');
    expect(printed('⅜" tube')).toBe('3/8" tube');
    expect(printed("1⅛ 2⅜ 3⅝ 4⅞ 5⅓ 6⅔")).toBe("1-1/8 2-3/8 3-5/8 4-7/8 5-1/3 6-2/3");
    // The font carries these: they stay themselves.
    expect(printed('1½" x ¾" x ¼"')).toBe('1½" x ¾" x ¼"');
    // Anything else it lacks is still "?".
    expect(printed("a✓b")).toBe("a?b");
  });

  it("keeps the separator when only the fraction is bold", () => {
    const line = layoutNote([{ runs: [{ text: "15" }, { text: "⅞", bold: true }] }], { width: 200, height: null }).lines[0];
    expect(line?.pieces.map((piece) => piece.text)).toEqual(["15", "-7/8"]);
  });

  it("prints the label a duct or pipe size goes by, whole", () => {
    const label = sizeLabel({ shape: "round", diameter: 15.875 * IN }, "imperial");
    expect(label).toContain("⅞");
    expect(printed(label)).not.toContain("?");
    expect(printed(label)).toContain("15-7/8");
  });

  it("is measured as what it prints", () => {
    const em = 3.5;
    expect(textWidth("regular", '15⅞"', em)).toBeCloseTo(textWidth("regular", '15-7/8"', em), 9);
    expect(textWidth("bold", "⅜", em)).toBeCloseTo(textWidth("bold", "3/8", em), 9);
    expect(advance("regular", "⅞", em)).toBeCloseTo(textWidth("regular", "7/8", em), 9);
    expect(advance("regular", "⅞", em, "5")).toBeCloseTo(textWidth("regular", "-7/8", em), 9);
    expect(printable("⅞")).toBe("7/8");
    expect(printable("⅞", "5")).toBe("-7/8");
    expect(printable("½")).toBe("½");
    expect(printable("✓")).toBe("?");
    const line = layoutNote([{ runs: [{ text: '15⅞"' }] }], { width: 200, height: null }).lines[0];
    expect(line!.right - line!.left).toBeCloseTo(textWidth("regular", '15-7/8"', line!.pieces[0]!.em), 6);
  });

  it("is one table for every writer", () => {
    expect(fractionFallback("⅞", "5")).toBe("-7/8");
    expect(fractionFallback("⅞", " ")).toBe("7/8");
    expect(fractionFallback("x", "5")).toBeUndefined();
  });

  it("still refuses the character in a note a person types", () => {
    expect(unsupportedCharacters('15⅞"')).toEqual(["⅞"]);
  });
});
