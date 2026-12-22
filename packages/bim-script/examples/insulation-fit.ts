/** Read only. Run npm run example -- insulation-fit --showcase on the data hall roof. */
import { checks, defineScript, units } from "@permitzip/bim-script";

const { mm } = units;
const insulationId = "roof-dh-flat";
const liningId = "deck-dh-roof";

export default defineScript({
  kind: "layout",
  reads: { levels: true, ids: ["roof-dh-flat", "deck-dh-roof", "roof-east-flat", "type-roof-flat-concrete", "deck-roof-east", "type-slab-concrete"] },
  parameters: {},
  run(ctx) {
    // Explicit proxy roles for this exercise only. The deck and roof stay unchanged.
    const point = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
    const pair = {
      insulationId, liningId, tolerance: mm(1),
      interface: {
        face: "underside" as const,
        outline: [point(36000, 3000), point(38000, 3000), point(38000, 3600), point(36000, 3600)],
      },
    };
    ctx.report("Solid overlap", checks.insulationPenetration(ctx, { insulationId, counterpartId: liningId }));
    ctx.report("Contact required", checks.insulationFit(ctx, { ...pair, expectedGap: mm(0) }));
    ctx.report("Air gap required", checks.insulationFit(ctx, { ...pair, expectedGap: mm(102) }));
    // Check the remaining material around the east deck’s duct and gas openings.
    ctx.report("East deck with openings", checks.insulationPenetration(ctx, {
      insulationId: "roof-east-flat", counterpartId: "deck-roof-east",
    }));
  },
});
