// SPDX-License-Identifier: Apache-2.0
/** Seat a square purlin on a 3:4 slope. Run with npm run example -- beam-roll. */
import { building, checks, defineScript, units } from "@permitzip/bim-script";

const { mm } = units;
const at = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "wall", "slab", "element_type"] },
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: mm(0) });
    const rafter = building.beam(ctx, {
      level, from: at(80000, 0), to: at(80000, 2400), width: mm(100), depth: mm(200), endOffset: mm(1800),
    });
    const purlin = building.beam(ctx, {
      level, from: at(78800, 1200), to: at(81200, 1200), width: mm(120), depth: mm(120),
    });
    // Rotate about the bottom line, right-handed from start to end. The
    // rafter top is at 900 mm here. A flat bottom cuts into its high side.
    const seat = (rollDeg: number, z: number) => {
      ctx.edit({ type: "set_element_placement", elementId: purlin, placement: {
        kind: "line", levelId: level, start: { x: 78800, y: 1200 }, end: { x: 81200, y: 1200 },
        vertical: "bottom", lateral: "center", startOffsetMm: z, endOffsetMm: z, rollDeg,
      } });
      const report = checks.clashReport(ctx, { ids: [purlin, rafter], types: ["structure"] });
      return report.by_rule["struct.member_clash"] ?? 0;
    };
    const angle = Math.atan(3 / 4) * 180 / Math.PI;
    ctx.report("Member clashes", { flat: seat(0, 900), lowered: seat(angle, 860), seated: seat(angle, 900) });
    ctx.report("Members", { rafter, purlin });
    if (ctx.decisions.storybook({ limit: 1 }).strictProvenance) {
      ctx.note({ publicNote: "Seated a synthetic purlin flush with its rafter to check member clashes." });
    }
    ctx.label("Roll the purlin to match the rafter");
  },
});
