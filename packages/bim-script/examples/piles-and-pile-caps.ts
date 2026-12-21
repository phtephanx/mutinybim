import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["column", "component"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Demonstrate a pile cap under a column using four example piles of explicit length. No capacity check is implied." });
    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const top = building.level(ctx, { name: "Level 2", elevation: units.ft(14) });
    // A steel column on a 7 ft square, 3 ft deep pile cap, its top 8 in. under the floor.
    const capTop = units.in(-8);
    const column = building.column(ctx, { level, at: p(10, 10), topLevel: top, baseOffset: capTop, section: "W10X33", mark: "C1" });
    const cap = building.footing(ctx, { level, at: p(10, 10), width: units.ft(7), thickness: units.in(36), baseOffset: capTop, mark: "PC1", classId: "struct.pile_cap" });
    // Four 16 in. piles, 40 ft long, on a 4 ft square, each 6 in. into the cap.
    const piles = [p(8, 8), p(12, 8), p(12, 12), p(8, 12)].map((at, i) =>
      building.pile(ctx, { level, at, diameter: units.in(16), length: units.ft(40), baseOffset: units.in(-38), mark: `P1-${i + 1}` }),
    );
    ctx.report("Pile cap foundation", { column, cap, piles });
    ctx.label("Put a column on a pile cap over four piles");
  },
});
