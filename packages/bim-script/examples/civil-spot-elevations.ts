/**
 * Three spot elevations build a proposed TIN and print on a civil plan.
 *
 * A top of curb and a finished-grade spot from the design, and a meet-existing
 * spot from a survey shot, placed as civil spot elevations. The TIN takes the
 * three as its vertices, a sample at their centroid reads back the plane they
 * make, and the plan on sheet C-111 prints each one with its code and its
 * project elevation. A separate tag names the verified site datum, or says
 * "datum not set" when the site has none.
 *
 * Run it: `npm run example -- civil-spot-elevations`.
 */
import { building, civil, defineScript, documents, units } from "@permitzip/bim-script";

const ft = units.ft;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["civil.spot_elevation", "civil.grading_surface"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Show how two design elevations and one survey shot define a proposed grade on C-111." });
    ctx.label("Place three spot elevations, build a TIN from them, and print them on a civil plan");
    const level = building.level(ctx, { id: "spot-demo-site", name: "Spot elevation site", elevation: ft(0) });

    // Synthetic plan points 300 ft east of the model origin, clear of anything else.
    const spots = [
      civil.spotElevation(ctx, { id: "spot-demo-tc", role: "top_of_curb", basis: "design", level, x: ft(300), y: ft(0), elevation: ft(100.5) }),
      civil.spotElevation(ctx, { id: "spot-demo-fg", role: "grade", basis: "design", level, x: ft(340), y: ft(0), elevation: ft(101.3) }),
      civil.spotElevation(ctx, { id: "spot-demo-me", role: "meet", basis: "survey", level, x: ft(300), y: ft(30), elevation: ft(99.9) }),
    ];
    const tin = civil.buildGradingSurface(ctx, { id: "gs-spot-demo", name: "Spot demo grade", role: "proposed", level, featureLineIds: [], spotElevationIds: spots });

    // The plane through the three spots, at their centroid: (100.5 + 101.3 + 99.9) / 3 = 100.5667 ft.
    const centroid = building.surfaceElevation(ctx, { x: ft(940 / 3), y: ft(10), elementId: tin });
    ctx.report("Spot TIN", { tin, spots, centroidElevationMm: centroid === null ? null : Math.round(centroid.elevationMm) });

    const sheet = documents.sheet(ctx, { number: "C-111", name: "Spot Elevations (Project Zero)", discipline: "civil", group: "Civil" });
    const plan = documents.planView(ctx, {
      level, name: "Spot elevations relative to project zero", scale: 48, discipline: "civil",
      crop: { from: { x: ft(290), y: ft(-10) }, to: { x: ft(352), y: ft(40) } },
    });
    documents.place(ctx, sheet, plan, { x: units.mm(400), y: units.mm(285) });
  },
});
