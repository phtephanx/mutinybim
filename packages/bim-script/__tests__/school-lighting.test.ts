/** @jest-environment node */
import { densityLoads, pinSpaceUse } from "@permitzip/bim-calc";
import { BUILTIN_SPACE_USES, SPACE_USE_RATE_TARGETS } from "@permitzip/bim-library";
import { electrical, units } from "../src/index";

describe("NEC 2020 Table 220.12 school and university lighting", () => {
  const area = units.of("area", 1000, "ft2");

  it.each([
    ["classroom_5_8", 25, 370],
    ["classroom_9_plus", 35, 470],
  ] as const)("pins the school rate for %s and preserves its own ventilation", (id, occupants, airflow) => {
    const row = BUILTIN_SPACE_USES.find((r) => r.id === id)!;
    const pin = pinSpaceUse("builtin", row, SPACE_USE_RATE_TARGETS);
    if (typeof pin === "string") throw new Error(pin);
    expect(pin.revision).toBe(2);
    expect(pin.occupantsPerM2! * area.value).toBeCloseTo(occupants);
    expect(pin.rates.find(r => r.key === "va")!.value * area.value).toBeCloseTo(3000);
    const result = densityLoads(row, SPACE_USE_RATE_TARGETS, { areaM2: area.value, occupants });
    expect(result.bag.va).toBeCloseTo(3000);
    expect(result.bag.cfm).toBeCloseTo(airflow);
  });

  it("reports the area minimum once, without adding connected load or another continuous multiplier", () => {
    const result = electrical.schoolLightingMinimum2020(area);
    expect(result.minimumVa).toBeCloseTo(3000);
    expect(result).toMatchObject({ vaPerFt2: 3, continuousIncluded: true, verified: false });
    expect(result.citation).toContain("NEC 2020 Table 220.12");
    expect(electrical.schoolLightingMinimum2020(units.of("area", 92.90304, "m2")).minimumVa).toBeCloseTo(3000);
  });

  it("refuses a length or missing floor area", () => {
    expect(() => electrical.schoolLightingMinimum2020(units.ft(10))).toThrow(/area/i);
    expect(() => electrical.schoolLightingMinimum2020(units.of("area", 0, "ft2"))).toThrow(/area/i);
  });
});
