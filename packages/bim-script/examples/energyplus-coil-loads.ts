// SPDX-License-Identifier: Apache-2.0
/**
 * Check what a native EnergyPlus load run will cover before queuing it.
 *
 * A space's saved load record is the coil load: the room plus its design
 * outdoor air, sensible and latent. The EnergyPlus export carries the same
 * outdoor air as the design-day calculation: each zone's
 * `DesignSpecification:OutdoorAir` is the governing ventilation result (Voz)
 * when the ventilation calculation has one. A design-day run on ideal-loads
 * systems then reports each system's coil rates, so the run returns
 * `loadBasis: "coil_with_ventilation"` with the latent load EnergyPlus solved
 * at the indoor design humidity.
 *
 * A run that cannot report coil rates (real HVAC systems, a weather-file
 * period, an older worker) returns `loadBasis: "zone"`: the room's sensible
 * load only, with `coolingLatentW` and `coolingTotalW` `null` and the reason
 * in `unavailable`. Nothing is estimated, and those spaces are not written
 * back (`writebackSkipped`).
 *
 * The script reads the model it runs on and changes nothing. On Showcase it
 * lists the rooms of sheet M-305. Run it: `npm run example -- energyplus-coil-loads`.
 */
import { defineScript, mechanical, thermal, units } from "@permitzip/bim-script";

const cfm = (m3PerS: number) => Math.round(units.in_(units.of("flow_air", m3PerS, "m3/s"), "cfm") * 10) / 10;

export default defineScript({
  kind: "route",
  notes: { publicNote: "Read each zone's design outdoor air in the EnergyPlus model and queue a design-day run that returns coil loads with outdoor air." },
  reads: { all: true, calc: ["mech.thermal_design_day_loads"] },
  parameters: {},
  run(ctx) {
    ctx.label("Check the outdoor air and load basis of an EnergyPlus run");
    const { summary, epJson } = thermal.compileEpJson(ctx, { hvacMode: "ideal_loads" });
    if (summary.counts.zones === 0) {
      ctx.report("No thermal zones", { note: "Add rooms with walls, a floor and a ceiling or roof, then run this again." });
      return;
    }

    // The document holds the figure the summary reports, zone by zone.
    const written = (epJson?.["DesignSpecification:OutdoorAir"] ?? {}) as Record<string, Record<string, unknown>>;
    for (const row of summary.designOutdoorAir) {
      const spec = written[`DSOA_${row.zoneName}`];
      if (row.source === "ventilation_calc" && (spec?.outdoor_air_method !== "Flow/Zone" || spec.outdoor_air_flow_per_zone !== row.m3PerS)) {
        throw new Error(`${row.zoneName}: the EnergyPlus model does not hold the governing outdoor air.`);
      }
    }

    // The design-day calculation uses the same outdoor air, so the two paths can be compared.
    const analytical = mechanical.designDayLoads(ctx);
    const analyticalOaCfm = new Map(analytical.spaces.map((s) => [String(s.spaceId), Number(s.oaCfm)]));
    const rows = summary.designOutdoorAir.map((row) => ({
      zone: row.zoneName,
      outdoorAirCfm: cfm(row.m3PerS),
      source: row.source,
      ...(row.standard ? { standard: row.standard } : {}),
      ...(analyticalOaCfm.has(row.spaceId) ? { designDayCalcCfm: Math.round((analyticalOaCfm.get(row.spaceId) ?? 0) * 10) / 10 } : {}),
    }));
    const apart = rows.filter((r) => r.designDayCalcCfm !== undefined && Math.abs(r.designDayCalcCfm - r.outdoorAirCfm) > 0.2);
    if (apart.length > 0) throw new Error(`Outdoor air differs between the EnergyPlus model and the design-day calculation in ${apart.map((r) => r.zone).join(", ")}.`);

    ctx.report("Design outdoor air in the EnergyPlus model", {
      zones: summary.counts.zones,
      totalOutdoorAirCfm: cfm(summary.designOutdoorAirM3PerS),
      fromVentilationCalc: summary.designOutdoorAir.filter((r) => r.source === "ventilation_calc").length,
      rows,
    });
    ctx.report("What a native run of this model returns", {
      loadBasis: summary.nativeLoadBasis,
      indoorRelativeHumidity: summary.indoorRelativeHumidity,
      coilRatesRequested: Object.keys((epJson?.["Output:Variable"] ?? {}) as object).length,
      latent: summary.nativeLoadBasis === "coil_with_ventilation"
        ? "Solved by EnergyPlus at the cooling peak, with the outdoor-air load in it."
        : "Not reported: coolingLatentW and coolingTotalW come back null with the reason, and nothing is written back.",
    });

    // Runs on a host with an EnergyPlus worker. The result's summary carries loadBasis, unavailable and writebackSkipped.
    thermal.runEnergyPlus(ctx, { label: "Design-day coil loads with outdoor air", hvacMode: "ideal_loads", writeback: false });
  },
});
