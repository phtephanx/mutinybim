// Run with npm run example -- civil-swept-terrain --showcase.
// C-107 compares ramp grades. C-108 isolates cross slope, crest clearance
// and both overhangs. Each route checks one synthetic limit at sampled points.
import { civil, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {
    levels: true, kinds: ["civil.feature_line", "civil.grading_surface", "zone", "slab", "room", "space"],
    calc: ["civil.swept_path"],
  },
  parameters: {},
  run(ctx) {
    ctx.label("Check preset and custom vehicle terrain on C-107 and C-108");
    const ramp = { surfaceId: "gs-c107-ramp", maxGradePct: 10 };
    const routes = [
      ["fl-c107-a", ramp],
      ["fl-c107-b", ramp],
      ["fl-c108-cross", { surfaceId: "gs-c108-cross", maxCrossSlopePct: 3 }],
      ["fl-c108-crest", { surfaceId: "gs-c108-crest", groundClearanceMm: 250 }],
      ["fl-c108-front", { surfaceId: "gs-c108-front", approachAngleDeg: 5 }],
      ["fl-c108-rear", { surfaceId: "gs-c108-rear", departureAngleDeg: 5 }],
    ] as const;
    for (const [featureLineId, terrain] of routes) {
      if (!ctx.model.find(featureLineId)) {
        ctx.report(featureLineId, "Route missing. Open Showcase C-107 and C-108 to run this check.");
        continue;
      }
      const result = civil.sweptPath(ctx, { vehicle: "su_30", featureLineId, terrain });
      if (!result.ok) throw new Error(result.reason);
      const value = (key: string) => result.run.values.find(row => row.key === key)?.value ?? null;
      ctx.report(featureLineId, {
        ...terrain, status: value("status"), peakGradePct: value("terrain_peak_grade_pct"),
        firstConflictMm: value("terrain_first_conflict_mm"),
        findings: result.run.issues.filter(issue => issue.severity === "error").map(issue => issue.message),
      });
    }

    // One read-time custom vehicle on the same 12% ramp (C-107 route B).
    // This does not change the saved line or assign an engineering design limit.
    if (ctx.model.find("fl-c107-b")) {
      const vehicle = {
        id: "yard-18", name: "Synthetic yard truck", widthFt: 8, wheelbaseFt: 18,
        frontOverhangFt: 5, rearOverhangFt: 5, maxSteerAngleDeg: 33,
      };
      const result = civil.sweptPath(ctx, { vehicle, featureLineId: "fl-c107-b", terrain: ramp });
      if (!result.ok) throw new Error(result.reason);
      const value = (key: string) => result.run.values.find(row => row.key === key)?.value ?? null;
      // Identify the supplied vehicle here. The public CalcRun exposes values and issues.
      ctx.report("C-107 route B · custom yard truck", {
        vehicleId: vehicle.id, vehicleSource: "custom", surfaceId: ramp.surfaceId,
        maxGradePct: ramp.maxGradePct, status: value("status"), peakGradePct: value("terrain_peak_grade_pct"),
        firstConflictMm: value("terrain_first_conflict_mm"),
        findings: result.run.issues.filter(issue => issue.severity === "error").map(issue => issue.message),
      });
    }
  },
});
