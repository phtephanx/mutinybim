/** On Showcase E-104, measure one duct bank way and check its ends. */
import { defineScript, routes } from "@permitzip/bim-script";

export default defineScript({
  kind: "route", reads: { kinds: ["run_segment", "run_fitting", "part", "mep_system"] }, parameters: {},
  run(ctx) {
    const trace = routes.tracePath(ctx, ["db-1-r1c1-s1", "db-1-r1c1-s2"]);
    ctx.report("Way 1 centerline, excluding conductor tails", {
      status: trace.status, issues: trace.issues, lengthMm: trace.lengthMm, levelId: trace.levelId,
      bends: trace.pieces.filter(piece => piece.radiusMm !== undefined),
    });
  },
});
