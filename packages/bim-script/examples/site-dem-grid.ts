// Run with npm run example -- site-dem-grid. This fixed, synthetic DEM
// matches the sampling exercise on C-001. It never contacts a provider.
import { defineScript, rendering } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  parameters: {},
  reads: { levels: true, kinds: ["site", "civil.grading_surface"] },
  run(ctx) {
    const id = "dem-ridge-fixture";
    ctx.label("Compare terrain spacing on a synthetic ridge");
    if (ctx.model.find(id)) {
      ctx.report("Existing example retained", id);
      return;
    }
    ctx.note({ publicNote: "Add the synthetic C-001 ridge as a proposed example surface. No surveyed elevations are implied." });
    const ridge = [40, 42, 45, 48, 51, 49, 50, 53, 76, 66, 54, 50, 47, 43, 40, 39, 38, 39, 40, 42, 43];
    const grid = {
      cols: 21, rows: 21,
      boundsWgs84: { south: 42.99729955341574, west: -80.00367913219884, north: 43.00270044658426, east: -79.99632086780116 },
      elevationsM: Array.from({ length: 21 }, (_, r) => ridge.map(z => z + (r - 10) / 10)).flat(),
      demSource: { kind: "synthetic" as const, provider: "Synthetic ridge", resolutionM: 30, spacingM: 30 },
    };
    const surface = rendering.importSiteDemGrid(ctx, grid, {
      id, origin: { latitudeDeg: 43, longitudeDeg: -80 }, name: "C-001 ridge example", role: "proposed",
    });
    const peakM = Math.max(...ridge);
    const coarsePeakM = Math.max(...Array.from({ length: 7 }, (_, k) => {
      const i = k * 20 / 6;
      const left = ridge[Math.floor(i)]!;
      return left + (ridge[Math.ceil(i)]! - left) * (i % 1);
    }));
    ctx.report("Centre profile", { ...surface, peakM, coarsePeakM, missedRiseM: peakM - coarsePeakM });
  },
});
