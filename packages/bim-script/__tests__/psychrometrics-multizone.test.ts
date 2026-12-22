/**
 * SPDX-License-Identifier: Apache-2.0
 *
 * Script-level tests for ASHRAE psychrometrics (`mechanical.psychrometrics`),
 * multi-design-day DOAS/RTU lookups (`op: "siteCondition"`), and multi-zone
 * ASHRAE 62.1 ventilation efficiency (`mechanical.ventilationMultiZone`).
 */
import { SITE_LOCATION_FEATURE } from "@permitzip/bim-kernel";
import { MECHANICAL_PACK } from "@permitzip/bim-pack-mechanical";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { PackSet, bindModelPacks } from "@permitzip/bim-pack";
import { building, defineScript, mechanical, runScript, sliceModel, units, type ScriptReport } from "../src";

describe("mechanical.psychrometrics and mechanical.ventilationMultiZone (#305)", () => {
  const packs = PackSet.create([MECHANICAL_PACK]);

  it("authors multiple RTU + DOAS design conditions and resolves each via siteCondition at site elevation", async () => {
    const model = createDemoModel();
    bindModelPacks(model.modelId, packs);
    const script = defineScript({
      kind: "layout",
      reads: {
        levels: true,
        calc: ["mech.psychrometric_state", "mech.psychrometric_coil", "mech.psychrometric_erv"],
      },
      parameters: {},
      run(ctx) {
        building.setSiteLocation(ctx, {
          location: {
            latitudeDeg: 29.7604,
            longitudeDeg: -95.3698,
            elevation: units.ft(50),
            timeZoneOffsetHours: -6,
            label: "Houston, TX",
          },
          climate: { climateZone: "2A", stationId: "KIAH", stationName: "Houston Intercontinental" },
          designConditions: [
            {
              id: "summer-0.4-db",
              label: "Summer 0.4% Cooling DB / MCWB (RTU)",
              season: "summer",
              basis: "cooling_dry_bulb",
              dryBulb: units.of("temperature", 97, "degF"),
              wetBulb: units.of("temperature", 77, "degF"),
              month: 7,
              day: 21,
            },
            {
              id: "summer-0.4-dp",
              label: "Summer 0.4% Peak Dew Point (DOAS)",
              season: "summer",
              basis: "peak_dew_point",
              dryBulb: units.of("temperature", 84, "degF"),
              dewPoint: units.of("temperature", 77, "degF"),
              month: 7,
              day: 21,
            },
            {
              id: "summer-0.4-enth",
              label: "Summer 0.4% Peak Enthalpy (DOAS)",
              season: "summer",
              basis: "peak_enthalpy",
              dryBulb: units.of("temperature", 92, "degF"),
              enthalpy: units.of("specific_enthalpy", 96, "kJ/kg"),
              month: 7,
              day: 21,
            },
            { id: "chart", label: "Chart peak", season: "summer", basis: "peak_enthalpy", dryBulb: 24, wetBulb: 16, enthalpyBtuLb: 28 },
          ],
        });

        const rtuPeak = mechanical.psychrometrics(ctx, { op: "siteCondition", idOrBasis: "cooling_dry_bulb" });
        const doasDp = mechanical.psychrometrics(ctx, { op: "siteCondition", idOrBasis: "peak_dew_point" });
        const doasEnth = mechanical.psychrometrics(ctx, { op: "siteCondition", idOrBasis: "peak_enthalpy" });

        // Compare DOAS coil load at peak enthalpy vs RTU cooling peak for 2000 CFM OA -> 55°F / 95% RH
        const coilDoas = mechanical.psychrometrics(ctx, {
          op: "coil",
          entering: { dryBulb: units.of("temperature", 92, "degF"), enthalpy: 96 },
          leaving: { dryBulb: units.of("temperature", 55, "degF"), relativeHumidityPct: 95 },
          airflow: units.of("flow_air", 2000, "cfm"),
        });

        // Cold-climate ERV check (Station 9 Winnipeg -33°C OA / 21°C EA at 85% sensible effectiveness)
        const ervCold = mechanical.psychrometrics(ctx, {
          op: "erv",
          outdoor: { dryBulb: -33, relativeHumidityPct: 80 },
          exhaust: { dryBulb: 21, relativeHumidityPct: 40 },
          airflow: units.of("flow_air", 60, "L/s"),
          sensibleEffectiveness: 0.85,
          latentEffectiveness: 0,
        });

        let rejected = false;
        try {
          mechanical.psychrometrics(ctx, { op: "state", dryBulb: 24, enthalpyBtuLb: 28, enthalpy: 47 });
        } catch (error) {
          rejected = String(error).includes("either enthalpy or enthalpyBtuLb");
        }
        ctx.report("conflict", { rejected });
        const chart = mechanical.psychrometrics(ctx, { op: "siteCondition", idOrBasis: "chart" });
        const direct = mechanical.psychrometrics(ctx, { op: "state", dryBulb: 24, enthalpyBtuLb: 28 });
        ctx.report("chart", chart.values);
        ctx.report("direct", direct.values);
        ctx.report("rtuPeak", rtuPeak.values);
        ctx.report("doasDp", doasDp.values);
        ctx.report("doasEnth", doasEnth.values);
        ctx.report("coilDoas", coilDoas.values);
        ctx.report("ervCold", ervCold.values);
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads, [], [SITE_LOCATION_FEATURE]),
      values: {},
      scriptHash: "test-psych-doas",
      packs,
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    const byLabel = (label: string) => out.report?.find((r: ScriptReport) => r.label === label)?.value as Record<string, number | boolean>;

    const rtu = byLabel("rtuPeak");
    const dp = byLabel("doasDp");
    const enth = byLabel("doasEnth");
    const coil = byLabel("coilDoas");
    const erv = byLabel("ervCold");

    expect(rtu.dry_bulb_f as number).toBeCloseTo(97, 0);
    expect(dp.dew_point_f as number).toBeCloseTo(77, 0);
    expect(byLabel("conflict").rejected).toBe(true);
    for (const label of ["direct", "chart"]) expect(byLabel(label).enthalpy_kj_per_kg).toBeCloseTo(47.264, 2);
    expect(enth.enthalpy_kj_per_kg as number).toBeCloseTo(96, 1);
    // Peak enthalpy DOAS day has higher enthalpy than sensible peak day
    expect(enth.enthalpy_kj_per_kg as number).toBeGreaterThan(rtu.enthalpy_kj_per_kg as number);
    expect(coil.total_tons as number).toBeGreaterThan(10);
    expect(coil.sensible_heat_ratio as number).toBeLessThan(0.6);
    // Station 9 -33°C -> +12.9°C supply leaving at 85% sensible effectiveness
    expect(erv.supply_leaving_dry_bulb_c as number).toBeCloseTo(12.9, 1);
    expect(erv.frost_risk).toBe(true);
  });

  it("evaluates multi-zone ASHRAE 62.1 Ev/Vot and surfaces unit airflow conflicts", async () => {
    const model = createDemoModel();
    bindModelPacks(model.modelId, packs);
    const script = defineScript({
      kind: "layout",
      reads: {
        levels: true,
        calc: ["mech.ventilation_multi_zone"],
      },
      parameters: {},
      run(ctx) {
        const mz = mechanical.ventilationMultiZone(ctx, {
          systemLabel: "ERV-1 / HP Group",
          standard: "ashrae_62_1",
          method: "appendix_a",
          unitOutdoorAir: units.of("flow_air", 1500, "cfm"),
          unitMinOutdoorAir: units.of("flow_air", 1600, "cfm"),
          zones: [
            { zoneId: "z-office", name: "Open Office", voz: 200, primaryAirflow: 2000 },
            { zoneId: "z-conf", name: "Conference", voz: 150, primaryAirflow: 300 },
            { zoneId: "z-lobby", name: "Lobby", voz: 100, primaryAirflow: 700 },
          ],
        });
        ctx.report("mz", {
          ok: mz.ok,
          ev: mz.ev,
          xs: mz.xs,
          votCfm: mz.votCfm,
          criticalZoneName: mz.criticalZoneName,
          unitComparison: mz.unitComparison,
          conflicts: mz.conflicts,
        });
      },
    });

    const out = await runScript(script, {
      slice: sliceModel(model, script.manifest.reads, [], [SITE_LOCATION_FEATURE]),
      values: {},
      scriptHash: "test-mz-script",
      packs,
    });

    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    const mz = out.report?.find((r: ScriptReport) => r.label === "mz")?.value as {
      ok: boolean;
      ev: number;
      xs: number;
      votCfm: number;
      criticalZoneName: string;
      unitComparison: string;
      conflicts: string[];
    };
    expect(mz.ok).toBe(true);
    expect(mz.xs).toBeCloseTo(0.15, 4);
    expect(mz.ev).toBeCloseTo(0.65, 4);
    expect(mz.votCfm).toBeCloseTo(450 / 0.65, 1);
    expect(mz.criticalZoneName).toBe("Conference");
    expect(mz.unitComparison).toBe("meets");
    expect(mz.conflicts.length).toBeGreaterThan(0);
  });
});
