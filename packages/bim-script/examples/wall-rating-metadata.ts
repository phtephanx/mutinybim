// SPDX-License-Identifier: Apache-2.0
import { building, checks, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, ids: ["m204-barrier"] },
  parameters: {},
  notes: { publicNote: "Check how a temporary wall with a rating claim is reviewed." },
  run(ctx) {
    const levelId = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const typeId = ctx.id("review-type");
    const elementId = ctx.id("review-wall");
    ctx.edit({ type: "create_element_type", typeId, name: "2-hour shaft wall", forKinds: ["wall"] });
    ctx.edit({ type: "create_element", kind: "wall", typeId, elementId, levelId,
      placement: { kind: "line", start: { x: 310000, y: 0 }, end: { x: 313000, y: 0 } },
      size: { heightMm: 3000, thicknessMm: 100 } });
    ctx.report("Review rating", checks.clashes(ctx, { onlyRules: ["architecture.wall_rating_metadata"],
      ids: [elementId, "m204-barrier"], scope: "all", includeLinked: false }));
  },
});
