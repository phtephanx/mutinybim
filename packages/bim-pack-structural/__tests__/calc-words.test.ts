/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Calc wording in either unit system: a measure prints as it always did in US
 * units and converts through bim-units in SI; a coefficient never converts.
 */
import { imperialUnitIn, unsupportedCharacters } from "@permitzip/bim-kernel";
import { measure, metricText, printableCalcText, say, wordsIn } from "../src/calc-words";

describe("calc wording", () => {
  const us = wordsIn("imperial");
  const si = wordsIn("metric");

  it("prints imperial measures as fmt did, leaving the unit the text names", () => {
    expect(us`Vu ${measure(160.33, "kip", 1)} kip vs φVc ${measure(229.47, "kip", 1)} kip`).toBe("Vu 160.3 kip vs φVc 229.5 kip");
    expect(us`hole ${measure(1.3125, "in", 4)} in.; q ${measure(2970.7, "psf", 0)} psf`).toBe("hole 1.3125 in.; q 2,971 psf");
  });

  it("converts each measure to SI and drops the US unit after it", () => {
    expect(si`Vu ${measure(160.33, "kip", 1)} kip vs φVc ${measure(229.47, "kip", 1)} kip`).toBe("Vu 713.2 kN vs φVc 1 020.7 kN");
    expect(si`Mu ${measure(118.73, "kip·ft", 1)} kip·ft`).toBe("Mu 161.0 kN·m");
    expect(si`As ${measure(2.79, "in²")} in² at ${measure(9.7, "in", 1)} in. on centre`).toBe("As 1 800 mm² at 246 mm on centre");
    expect(si`f'c ${measure(4000, "psi", 0)} psi, Fy ${measure(36, "ksi", 0)} ksi, q ${measure(3000, "psf", 0)} psf`).toBe("f'c 27.58 MPa, Fy 248.2 MPa, q 143.6 kPa");
    expect(si`${measure(300, "lb", 0)} lb at ${measure(18, "in", 0)} in. past; area ${measure(49, "ft²", 1)} ft², width ${measure(7, "ft", 1)} ft`).toBe("1.33 kN at 457 mm past; area 4.55 m², width 2.13 m");
  });

  it("keeps a tenth of a millimetre on lengths under 100 mm", () => {
    expect(metricText(measure(0.1875, "in", 4))).toBe("4.8 mm");
    expect(metricText(measure(35.5, "in", 2))).toBe("902 mm");
  });

  it("never converts a coefficient, a ratio or a bar mark", () => {
    const line = (w: typeof us) => w`0.65 × ${"0.40"} × ${measure(168, "kip", 1)} kip; X = ${(0.214).toFixed(3)}; 9 #5`;
    expect(line(us)).toBe("0.65 × 0.40 × 168.0 kip; X = 0.214; 9 #5");
    expect(line(si)).toBe("0.65 × 0.40 × 747.3 kN; X = 0.214; 9 #5");
  });

  it("does not take a word that starts like a unit for the unit", () => {
    expect(si`${measure(10, "in", 0)} inside`).toBe("254 mm inside");
  });

  it("prints an infinite capacity as ∞ in both systems", () => {
    expect(us`${measure(Infinity, "kip", 1)} kip`).toBe("∞ kip");
    expect(si`${measure(Infinity, "kip", 1)} kip`).toBe("∞");
  });

  it("say() gives both lines, and the SI line has no US unit", () => {
    const both = say((w) => w`ld ${measure(14.2, "in", 1)} in. vs ${measure(34.1, "in", 1)} in. available`);
    expect(both.words).toBe("ld 14.2 in. vs 34.1 in. available");
    expect(both.wordsMetric).toBe("ld 361 mm vs 866 mm available");
    expect(imperialUnitIn(both.words)).not.toBeNull();
    expect(imperialUnitIn(both.wordsMetric)).toBeNull();
  });

  it("spells out what the sheet font cannot print", () => {
    expect(printableCalcText("Vu 12 kip vs φVc 20 kip")).toBe("Vu 12 kip vs phi Vc 20 kip");
    expect(printableCalcText("λ = 0.82, λn' = 2.1 in.; ℓ = 4.2 in.; t = ℓ·√(2Pu/(0.9·Fy·B·N))")).toBe("lambda = 0.82, lambda.n' = 2.1 in.; l = 4.2 in.; t = l·sqrt(2Pu/(0.9·Fy·B·N))");
    const all = "÷≤−×ₓλ§°∞²γ·μφ√ℓψα—βρε…→✓✗–";
    expect(unsupportedCharacters(printableCalcText(all))).toEqual([]);
  });
});
