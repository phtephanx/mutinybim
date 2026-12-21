// Showcase C-103. Compare the dates in Manage > Groups & phases > Play 4D schedule.
// Follow linked phases is optional. This report leaves every view unchanged.
import { defineScript, schedule } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    for (const on of ["2026-04-01", "2026-06-20"]) {
      const frame = schedule.playback(ctx, on);
      ctx.report("Planned work on " + on, {
        phase: frame.linkedPhase?.id ?? null,
        active: frame.elementIds["in-progress"],
        stages: schedule.stages(ctx, { on }).map((stage) => ({
          name: stage.name,
          planned: stage.plannedState ?? "undated",
        })),
      });
    }
  },
});
