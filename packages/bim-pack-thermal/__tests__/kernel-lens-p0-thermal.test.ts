// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Regression tests for /kernel-lens P0 fixes in bim-pack-thermal and
 * Showcase HVAC/thermal integration.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asElementId, type ScenarioOverlay } from "@permitzip/bim-kernel";
import {
  applyAnnualRunPeriodToEpJson,
  compileModelToEpJson,
  compareScenarios,
  parseAnnualEnergyResults,
  validateEpJsonDocument,
} from "../src";

describe("kernel-lens P0 thermal regressions", () => {
  it("Showcase HVAC compile excludes plumbing recirc pump rp-1, avoids CRAH-1/3 cycle onto sp-211, and tracks HVAC watchedElementIds", () => {
    const model = createShowcaseDemoModel();
    const compiled = compileModelToEpJson(model, { hvacMode: "auto" });
    expect(validateEpJsonDocument(compiled.epJson).ok).toBe(true);

    // Plumbing DHW recirc pump rp-1 must NOT be compiled into an HVAC HW plant loop
    const epText = compiled.jsonText;
    expect(epText).not.toMatch(/rp-1/i);
    expect(epText).not.toMatch(/plumbing-recirc-pump/i);

    // Showcase CRAH-1/3 serve Data Hall 01/02 (sp-214/sp-217), NEVER cycle through CH-1 onto sp-211, and do NOT mistake MERV-13 filter for ERV
    const airLoopSummaries = compiled.hvacTopology?.airLoops ?? [];
    const crahLoops = airLoopSummaries.filter((l) => /crah/i.test(l.name) || /crah/i.test(l.equipmentMark));
    expect(crahLoops.length).toBeGreaterThanOrEqual(2);
    for (const loop of crahLoops) {
      expect(loop.servedZoneNames.some((z) => z.includes("sp-211"))).toBe(false);
      expect(loop.hasEnergyRecovery).toBe(false);
    }
    // The Showcase gas/DX unit has an economizer and no heat exchanger.
    const rtuLoop = airLoopSummaries.find((l) => l.equipmentMark === "RTU-1");
    expect(rtuLoop).toMatchObject({
      equipmentId: "rtu-1",
      kind: "rtu",
      heatingCoilType: "Coil:Heating:Fuel",
      coolingCoilType: expect.stringMatching(/^Coil:Cooling:DX:/),
      hasEnergyRecovery: false,
    });

    // Showcase CHW PlantLoop compiles BOTH chillers + 24/7 data center schedule + custom chiller curve
    const plantLoops = (compiled.epJson as Record<string, Record<string, unknown>>).PlantLoop ?? {};
    expect(Object.keys(plantLoops)).toContain("CHW_PlantLoop");
    expect(Object.keys(plantLoops)).not.toContain("HW_PlantLoop");

    const schedules = (compiled.epJson as Record<string, Record<string, unknown>>)["Schedule:Compact"] ?? {};
    expect(Object.keys(schedules)).toContain("occ_showcase_datacenter_24x7");
    expect(Object.keys(schedules)).toContain("occ_showcase_office");

    // watchedElementIds includes HVAC equipment and logical links
    expect(compiled.watchedElementIds).toContain(asElementId("rtu-1"));
    expect(compiled.watchedElementIds).toContain(asElementId("dc-ch-1"));
  });

  it("applyAnnualRunPeriodToEpJson clamps invalid calendar days (e.g. Feb 31 -> Feb 28)", () => {
    const model = createShowcaseDemoModel();
    const base = compileModelToEpJson(model);
    const annual = applyAnnualRunPeriodToEpJson(base.epJson, {
      beginMonth: 2,
      beginDay: 31,
      endMonth: 4,
      endDay: 31,
    });
    const runPeriods = (annual.epJson as Record<string, Record<string, Record<string, unknown>>>).RunPeriod ?? {};
    const rp = Object.values(runPeriods)[0];
    expect(rp?.begin_month).toBe(2);
    expect(rp?.begin_day_of_month).toBe(28);
    expect(rp?.end_month).toBe(4);
    expect(rp?.end_day_of_month).toBe(30);
    expect(annual.epJsonDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("parseAnnualEnergyResults does not double-count meterCsv over summaryJson, skips DesignDay rows, and preserves gas monthly", () => {
    const meterCsv = [
      "Date/Time,Electricity:Facility [J](Monthly),NaturalGas:Facility [J](Monthly)",
      "07/21 24:00:00,9999999999,0", // DesignDay sizing row -> must be skipped
      "January,3600000000,1800000000", // 1000 kWh elec + 500 kWh gas = 1500 kWh
      "February,3600000000,0", // 1000 kWh
    ].join("\n");

    const parsed = parseAnnualEnergyResults(
      {
        summaryJson: {
          monthlyKwh: [1500, 1000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        },
        meterCsv,
      },
      1000,
    );
    // Must NOT double-count January (1500 + 1500 = 3000) or leak DesignDay into July
    expect(parsed.monthlyKwh[0]).toBeCloseTo(1500, 1);
    expect(parsed.monthlyKwh[1]).toBeCloseTo(1000, 1);
    expect(parsed.monthlyKwh[6]).toBe(0);
  });

  it("compareScenarios analytical fallback reflects HVAC COP improvements instead of reporting 0 savings", () => {
    const model = createShowcaseDemoModel();
    const highCopScenario: ScenarioOverlay = {
      scenario: {
        id: "high-cop-chiller",
        label: "High-Efficiency Magnetic-Bearing Chiller (COP 6.5)",
        kind: "hvac",
      },
      overrides: [
        {
          elementId: asElementId("dc-ch-1"),
          values: { cooling_cop: 6.5 },
        },
      ],
    };
    const cmp = compareScenarios(model, [highCopScenario], {
      defaultCoolingCop: 3.0,
    });
    const row = cmp.scenarios.find((r) => r.id === "high-cop-chiller");
    expect(row).toBeDefined();
    expect(row!.annualEnergy.totalSiteKwh).toBeLessThan(cmp.baseline.annualEnergy.totalSiteKwh);
  });
});
