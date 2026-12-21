/**
 * @jest-environment node
 *
 * Sheet P-113: the water and sewer demand for a utility service-availability
 * letter, worked from 24 one-bedroom, 16 two-bedroom and 4 three-bedroom
 * units with a pool, a clubhouse, a fitness room and 2,400 ft² of retail.
 *
 * Worked by hand:
 * - WSFU: 24 × 5.2 (UNIT-1BR) + 20 × 8.4 (UNIT-2BR, UNIT-3BR) = 292.8;
 *   pool hose bibb 2.5; clubhouse 2 × 5 + 2 × 2 + 2 = 16; fitness
 *   5 + 2 + 0.25 = 7.25; retail 5 + 2 + 3 = 10. Total 328.55.
 * - Peak water: ASHRAE Curve C (apartments) at 328.55 WSFU = 43.6 gpm. A 1"
 *   meter (AWWA C700, 50 gpm). Copper type K: 1-1/2" (1.481 in ID) runs
 *   8.1 ft/s, over 8, so 2" (1.959 in ID) at 4.64 ft/s.
 * - Sewer (12VAC5-610-670 Table 5.1): 68 bedrooms × 150 = 10,200; pool
 *   40 swimmers × 10 = 400; retail 2.4 × 300 = 720. 11,320 gpd. Population
 *   11,320 / 75 = 150.9; Harmon gives 4.3, bounded to 4.0: 45,280 gpd peak.
 */
import { executeCommand, sheetProof, storedViewportOverhangs } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { showcaseUtilityDemand, UTILITY_DEMAND_SHEET, UTILITY_DEMAND_TABLE, UTILITY_DEMAND_VIEWPORT } from "../src/seed/showcase-utility-demand";

describe("Showcase P-113: utility demand summary", () => {
  const model = createShowcaseDemoModel();
  const report = showcaseUtilityDemand(model);

  it("works water and sewer demand from the unit mix and amenities", () => {
    expect(report.dwellingUnits).toBe(44);
    expect(report.bedrooms).toBe(68);
    expect(report.rows.map((r) => [r.label, r.count, r.wsfu])).toEqual([
      ["1BR unit", 24, 124.8],
      ["2BR unit", 16, 134.4],
      ["3BR unit", 4, 33.6],
      ["Pool", 1, 2.5],
      ["Clubhouse", 1, 16],
      ["Fitness room", 1, 7.25],
      ["Retail", 1, 10],
    ]);
    expect(report.rows.find((r) => r.label === "1BR unit")?.wsfuSource).toContain("UNIT-1BR");
    expect(report.water.totalWsfu).toBeCloseTo(328.55, 2);
    expect(report.water.peakGpm).toBeCloseTo(43.6, 1);
    expect(report.water.meter?.size).toBe('1"');
    expect(report.water.service).toMatchObject({ size: '2"', velocityFps: 4.64 });
    expect(report.sewer.averageGpd).toBe(11_320);
    expect(report.sewer.peakFactor).toBe(4);
    expect(report.sewer.peakGpd).toBe(45_280);
  });

  it("prints the table on P-113, marked preliminary, with every rate cited", () => {
    expect(model.elements[UTILITY_DEMAND_SHEET]).toMatchObject({ kind: "sheet", number: "P-113", title: "UTILITY DEMAND SUMMARY" });
    expect(model.elements[UTILITY_DEMAND_VIEWPORT]).toMatchObject({ kind: "viewport" });
    expect(storedViewportOverhangs(model, [UTILITY_DEMAND_VIEWPORT])).toEqual([]);
    const table = JSON.stringify(model.elements[UTILITY_DEMAND_TABLE]);
    expect(table).toContain("PRELIMINARY, FOR COORDINATION ONLY");
    expect(table).toContain("The utility's own design flow rates");
    expect(table).toContain("12VAC5-610-670 Table 5.1");
    expect(table).toContain("AWWA C700");
    expect(table).toContain("Ten States Standards §11.243");
    expect(table).toContain("Peak sewer flow");
    expect(table).toContain("DN50");
    expect(table).toContain("L/s");
    expect(table).toContain("m²");
    expect(table).not.toContain("7492");
    const metric = executeCommand(model, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    if (!metric.ok) throw new Error(metric.error.message);
    expect(sheetProof(metric.model, UTILITY_DEMAND_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
  });
});
