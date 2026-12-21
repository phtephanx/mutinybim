/** Read only. Run npm run example -- insulation-fit --showcase on the A-201 section. */
import { checks, defineScript, units } from "@permitzip/bim-script";

const { mm } = units;
const insulationId = "roof-east-flat";
const liningId = "deck-roof-east";

export default defineScript({
  kind: "layout",
  reads: { levels: true, ids: ["roof-east-flat", "type-roof-flat-concrete", "deck-roof-east", "type-slab-concrete"] },
  parameters: {},
  run(ctx) {
    // Explicit proxy roles for this exercise only. The deck and roof stay unchanged.
    const point = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
    const pair = {
      insulationId, liningId, tolerance: mm(1),
      interface: {
        face: "underside" as const,
        outline: [point(12000, 3000), point(14000, 3000), point(14000, 3600), point(12000, 3600)],
      },
    };
    ctx.report("Solid overlap", checks.insulationPenetration(ctx, { insulationId, counterpartId: liningId }));
    ctx.report("Designed air gap", checks.insulationFit(ctx, { ...pair, expectedGap: mm(102) }));
    ctx.report("Contact required", checks.insulationFit(ctx, { ...pair, expectedGap: mm(0) }));
  },
});
