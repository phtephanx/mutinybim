// Synthetic comparison values. Supply the actual design and adopted criterion for a project.
import { building, defineScript, plumbing, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["run_segment"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Place a synthetic drain to compare measured fall with a design target and a separate exercise criterion." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const pipe = routes.along(ctx, {
      level, domain: "pipe", size: routes.pipe(units.in(4), "pvc"),
      system: { id: "fall-demo", kind: "sanitary", name: "Fall exercise" },
      points: [{ x: units.ft(700), y: units.ft(700) }, { x: units.ft(712), y: units.ft(700) }],
      height: units.ft(-1), slope: { rise: units.in(0.25), per: units.ft(1) }, flow: "with_points",
    });
    const report = plumbing.drainFall(ctx, {
      segment: pipe.segment(1), upstream: "start", downstream: "end",
      design: { drop: units.in(4), per: units.ft(12), source: "Synthetic design detail A" },
      minimum: { drop: units.in(2), per: units.ft(12), source: "Synthetic exercise criterion B" },
    });
    ctx.report("Signed drain fall", report);
    ctx.label(`Design against criterion: ${report.designAgainstMinimum}. Model against design: ${report.modelAgainstDesign}.`);
  },
});
