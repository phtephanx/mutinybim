// SPDX-License-Identifier: Apache-2.0
// Door fire ratings read as durations in minutes, keeping the text as written. Synthetic doors; no code check.
import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Place sample doors with written fire ratings to show how each one reads as a duration." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const walls = building.walls(ctx, { level, points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(40), y: units.ft(0) }, { x: units.ft(40), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }], closed: true, thickness: units.in(8), height: units.ft(10) });
    const written: Record<string, string> = { R1: "60 min", R2: "1 h", R3: "1-hour", R4: "90" };
    const doors: Record<string, string> = {};
    let along = 6;
    for (const [mark, fireRating] of Object.entries(written)) {
      doors[mark] = building.door(ctx, { wall: walls.element(1), along: units.ft(along), width: units.in(36), mark, fireRating });
      along += 8;
    }
    // Read each door's rating back from the model: the text stays as written, the minutes are read from it.
    // A bare number ("90") has no unit, so it is reported as such, not guessed as minutes or hours.
    const rating = (mark: string) => {
      const door = ctx.model.get(doors[mark]!);
      if (door.kind !== "opening") throw new Error("Expected door " + mark);
      const values = door.values;
      return values && typeof values === "object" && "arch.fire_rating" in values ? values["arch.fire_rating"] : undefined;
    };
    ctx.report("Door ratings as durations", Object.keys(written).map((mark) => ({ mark, ...units.duration(rating(mark)) })));
    const [r1, r2] = [units.duration(rating("R1")), units.duration(rating("R2"))];
    ctx.report("R1 (60 min) and R2 (1 h) are the same rating", r1.s === "minutes" && r2.s === "minutes" && r1.minutes === r2.minutes);
  },
});
