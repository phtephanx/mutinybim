/**
 * Checks a wall base explicitly bound to a native slab with a 40 mm offset.
 * Raising the slab leaves its intended wall base higher than the wall's top.
 * Raising the top constraint gives the base room to follow the slab again.
 *
 * Run locally with `npm run example -- wall-floor-junctions`.
 */
import { building, checks, defineScript, units } from "@permitzip/bim-script";

const { mm } = units;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "slab"] },
  parameters: {},
  run(ctx) {
    const wallLevel = building.level(ctx, { id: "junction-wall-level", name: "Junction wall datum", elevation: mm(0) });
    const slabLevel = building.level(ctx, { id: "junction-slab-level", name: "Junction slab datum", elevation: mm(1000) });
    const wallTop = building.level(ctx, { id: "junction-wall-top", name: "Junction wall head", elevation: mm(1160) });
    const slabId = "junction-slab";
    const wallId = "junction-slab-wall";

    ctx.edit({
      type: "create_element", kind: "slab", elementId: slabId, levelId: slabLevel,
      placement: { kind: "area", outline: [{ x: 94000, y: -500 }, { x: 101000, y: -500 },
        { x: 101000, y: 500 }, { x: 94000, y: 500 }] },
      size: { thicknessMm: 200 },
    });
    ctx.edit({
      type: "create_element", kind: "wall", elementId: wallId, levelId: wallLevel,
      placement: { kind: "line", start: { x: 94500, y: 0 }, end: { x: 100500, y: 0 } },
      size: { thicknessMm: 200 }, topLevelId: wallTop,
      baseSurface: { to: "floor", elementId: slabId, offsetMm: 40 },
    });

    ctx.report("Before raising the slab", checks.clashReport(ctx, { ids: [wallId], types: ["junctions"], detail: "full" }));

    // The existing wall foot remains at 1040 mm when its new target (1190 mm) would be above its 1160 mm head.
    ctx.edit({ type: "update_level", levelId: slabLevel, elevationMm: 1150 });
    ctx.report("After raising the slab", checks.clashReport(ctx, { ids: [wallId], types: ["junctions"], detail: "full" }));

    // Raise the head and let the existing binding bring the wall foot to 1190 mm.
    ctx.edit({ type: "update_level", levelId: wallTop, elevationMm: 4000 });
    ctx.report("After correcting the wall head", checks.clashReport(ctx, { ids: [wallId], types: ["junctions"], detail: "full" }));

    if (ctx.decisions.storybook({ limit: 1 }).strictProvenance) {
      ctx.note({ publicNote: "Demonstrated the wall-base clearance check on a raised slab and corrected the wall head while preserving the designed offset." });
    }
    ctx.label("Check and correct a wall-to-slab junction");
  },
});
