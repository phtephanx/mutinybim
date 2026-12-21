import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["column", "component", "drawing_item", "dimension", "view", "sheet"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Demonstrate an L-shaped footing and an explicit footing join. Geometry and quantities only; no bearing or capacity check is implied." });
    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const top = building.level(ctx, { name: "Level 2", elevation: units.ft(14) });
    const seat = units.in(-12);
    // Two footings that overlap by 4 x 4 ft, then joined: an exact L, 72 sq ft (12 x 4 + 4 x 10 - 4 x 4).
    const f1 = building.footing(ctx, { level, at: p(6, 2), width: units.ft(12), depth: units.ft(4), thickness: units.in(18), baseOffset: seat, mark: "F1" });
    const f2 = building.footing(ctx, { level, at: p(2, 5), width: units.ft(4), depth: units.ft(10), thickness: units.in(18), baseOffset: seat, mark: "F2" });
    // Columns stand on each arm; they keep bearing on the joined footing.
    const c1 = building.column(ctx, { level, at: p(9, 2), topLevel: top, baseOffset: seat, section: "W10X33", mark: "C1" });
    const c2 = building.column(ctx, { level, at: p(2, 8), topLevel: top, baseOffset: seat, section: "W10X33", mark: "C2" });
    const joined = building.joinFootings(ctx, { footings: [f1, f2] });
    // An L footing drawn straight from its corners, 20 ft away.
    const l = building.footing(ctx, { level, at: p(26, 0), outline: [p(0, 0), p(12, 0), p(12, 4), p(4, 4), p(4, 10), p(0, 10)], thickness: units.in(18), baseOffset: seat, mark: "F3" });
    // Different thickness at the same top: an 18 in. and a 24 in. footing join into one with a stepped bottom, 40 sq ft at
    // 18 in. plus the 24 sq ft that are 24 in. deep (no single thickness), the 8 sq ft overlap counted once at 24 in.
    const g1 = building.footing(ctx, { level, at: p(46, 0), width: units.ft(6), depth: units.ft(4), thickness: units.in(18), baseOffset: seat, mark: "F4" });
    const g2 = building.footing(ctx, { level, at: p(50, 0), width: units.ft(6), depth: units.ft(4), thickness: units.in(24), baseOffset: seat, mark: "F5" });
    const stepped = building.joinFootings(ctx, { footings: [g1, g2] });
    ctx.report("Stepped footing", { id: stepped.id, depthsMm: stepped.depthsMm, volumeCuFt: Math.round(stepped.volumeMm3 / 28316846.592 * 100) / 100 });
    ctx.report("Joined footing", { id: joined.id, absorbed: joined.absorbed, areaSqFt: Math.round(joined.areaMm2 / 92903.04 * 100) / 100, volumeCuFt: Math.round(joined.volumeMm3 / 28316846.592 * 100) / 100, columns: [c1, c2], lShaped: l });
    ctx.label("Join two overlapping footings into an L and draw an L footing");
  },
});
