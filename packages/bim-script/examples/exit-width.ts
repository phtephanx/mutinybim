// SPDX-License-Identifier: Apache-2.0
/** Synthetic comparison only. Supply reviewed project criteria and verified measurements for real work. */
import { building, checks, defineScript, units } from "@permitzip/bim-script";

const { mm } = units;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["architecture.stair"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare two synthetic stair exits without treating nominal widths as measured clear widths." });
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
    const topLevel = building.level(ctx, { name: "Station 0 trial floor", elevation: mm(3060), buildingStory: false });
    const stair = (y: number) => building.stair(ctx, {
      level, topLevel, risers: 18, width: mm(1200),
      from: { x: mm(-15000), y: mm(y) }, to: { x: mm(-9900), y: mm(y) },
    });
    const a = stair(-15000);
    const b = stair(-9000);
    const reading = (value: number, verified: boolean) => ({ value: mm(value), verified, source: "Synthetic field log S-69" });
    const review = checks.exitWidth(ctx, {
      criteria: {
        source: "Station 0 synthetic worksheet W-69", maxCreditShare: 0.5,
        maxRise: mm(175), minRun: mm(270), qualifyingStairPerPerson: mm(7),
        otherStairPerPerson: mm(9), levelPerPerson: mm(5.5),
      },
      exits: [
        { id: a, kind: "stair", minimum: mm(1050), rise: reading(170, true), run: reading(300, true), clearWidth: reading(1130, true) },
        { id: b, kind: "stair", minimum: mm(1050), rise: reading(170, false), run: reading(300, true), clearWidth: reading(1130, true) },
      ],
      scenarios: [
        { name: "Day", occupants: 160, assigned: { [a]: 80, [b]: 80 } },
        { name: "Event", occupants: 320, assigned: { [a]: 170, [b]: 150 } },
      ],
    });
    ctx.report("Station 0 exit widths", review);
    ctx.label("Review two stair exits with one unverified riser");
  },
});
