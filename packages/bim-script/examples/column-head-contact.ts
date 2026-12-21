/** Run locally with `npm run example -- column-head-contact`. */
import { building, checks, defineScript, units } from "@permitzip/bim-script";

const { mm } = units;

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { id: "contact-level", name: "Column contact example", elevation: mm(0) });
    const point = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
    const columnId = building.column(ctx, { level, at: point(0, 0), width: mm(80), depth: mm(120), height: mm(1000) });
    const targetId = building.roof(ctx, {
      level, points: [point(-40, -100), point(40, -100), point(40, 100), point(-40, 100)],
      form: "shed", baseOffset: mm(921), thickness: mm(160), slopeDirectionDeg: 90, slopeRise: 0.79,
    });
    const contact = building.columnHeadContact(ctx, { columnId, targetId });
    ctx.report("Post edges", checks.clashReport(ctx, { ids: [contact], types: ["junctions"], detail: "full", tolerance: mm(2) }));
    if (ctx.decisions.storybook({ limit: 1 }).strictProvenance) {
      ctx.note({ publicNote: "Compared the whole column head with the sloping roof underside." });
    }
    ctx.label("Check both edges of a post under a sloping rafter");
  },
});
