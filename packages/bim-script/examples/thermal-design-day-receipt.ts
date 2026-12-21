/**
 * Use existing native space boundaries and typed source conditions to prepare
 * one synthetic thermal zone. The kit reports the input basis without a solver
 * call. The same saved model can then be checked through a native thermal worker.
 *
 * Run: npm run example -- thermal-design-day-receipt
 */
import { building, defineScript, mechanical, thermal, units } from "@permitzip/bim-script";

const ft = units.ft;
const xy = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const temp = (value: number) => units.of("temperature", value, "degF");

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["site"] },
  parameters: {},
  run(ctx) {
    ctx.label("Prepare a synthetic EnergyPlus design-day basis");
    ctx.note({ publicNote: "Create a synthetic zone and set the site location and design days to review thermal inputs before a solver run." });
    const level = building.level(ctx, { name: "Synthetic thermal test level", elevation: ft(0) });
    const outside = [xy(0, 0), xy(20, 0), xy(20, 16), xy(0, 16)];
    building.walls(ctx, { level, points: outside, closed: true, thickness: units.in(8), height: ft(10) });
    building.floor(ctx, { level, points: outside, thickness: units.in(6) });
    const space = building.spaceInWalls(ctx, { level, inside: xy(10, 8), name: "Synthetic review zone", number: "T01" });
    building.ceiling(ctx, { level, space, outline: [xy(1, 1), xy(19, 1), xy(19, 15), xy(1, 15)], height: ft(9) });
    building.setSiteLocation(ctx, {
      location: { latitudeDeg: 39.74, longitudeDeg: -104.99, timeZoneOffsetHours: -7, elevation: ft(5200), label: "Synthetic design-day site" },
      designConditions: [
        { id: "test-cooling", label: "Synthetic Summer", season: "summer", dryBulb: temp(95), wetBulb: temp(73.4), month: 7, day: 21 },
        { id: "test-heating", label: "Synthetic Winter", season: "winter", dryBulb: temp(14), month: 1, day: 21 },
      ],
    });
    const review = mechanical.thermalDesignDayBasis(ctx);
    const summer = review.designDays.find((day) => day.id === "test-cooling");
    if (review.schemaErrors.length || !review.expectedZones.some((zone) => zone.spaceId === space)
      || summer?.source !== "authored" || summer.dryBulb.unit !== "degC" || Math.abs(summer.dryBulb.value - 35) > 1e-8) {
      throw new Error("Synthetic solver basis did not retain the authored zone, source or unit.");
    }
    ctx.report("EnergyPlus design-day basis (no dispatch)", review);
    // Preview a zero-infiltration sensitivity before passing the same option to thermal.runEnergyPlus.
    const sealed = thermal.compileEpJson(ctx, { infiltrationAch: 0 });
    if (!sealed.summary.valid || sealed.epJson?.["ZoneInfiltration:DesignFlowRate"]) {
      throw new Error("The zero ACH trial did not compile as a sealed envelope.");
    }
    const site = building.siteLocation(ctx);
    ctx.report("Solar orientation", {
      clockwisePlanToTrueNorthDeg: site.trueNorthDeg,
      energyPlusBuildingNorthAxisDeg: sealed.summary.buildingNorthAxisDeg,
    });
    ctx.report("Zero ACH trial", { digest: sealed.summary.digest, zones: sealed.summary.counts.zones });
  },
});
