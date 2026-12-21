import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["column", "component"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Demonstrate concrete foundation pedestals on a pad footing: one rectangular, one round. Geometry and quantities only; no capacity check is implied." });
    const p = (x: number, y: number) => ({ x: units.ft(1000 + x), y: units.ft(y) });
    const level = building.level(ctx, { name: "Sample Pier Base", elevation: units.ft(0) });
    const top = building.level(ctx, { name: "Sample Pier Top", elevation: units.ft(14) });
    // Pad footings 18 in. thick, their tops 30 in. under the floor.
    const footingTop = units.in(-30);
    const f1 = building.footing(ctx, { level, at: p(10, 10), width: units.ft(6), thickness: units.in(18), baseOffset: footingTop, mark: "F1" });
    const f2 = building.footing(ctx, { level, at: p(24, 10), width: units.ft(6), thickness: units.in(18), baseOffset: footingTop, mark: "F2" });
    // A 24 x 24 in. rectangular pier and a 24 in. round one, 30 in. tall, standing on each footing's top.
    const pier = building.pedestal(ctx, { level, at: p(10, 10), width: units.in(24), depth: units.in(24), height: units.in(30), baseOffset: footingTop, mark: "PD1" });
    const round = building.pedestal(ctx, { level, at: p(24, 10), width: units.in(24), shape: "round", height: units.in(30), baseOffset: footingTop, mark: "PD2" });
    // Steel columns bear on the pedestal tops, so their load reaches the footings through the pedestals.
    const c1 = building.column(ctx, { level, at: p(10, 10), topLevel: top, section: "W10X33", mark: "C1" });
    const c2 = building.column(ctx, { level, at: p(24, 10), topLevel: top, section: "W10X33", mark: "C2" });
    ctx.report("Pedestals", { footings: [f1, f2], pedestals: [pier, round], columns: [c1, c2] });
    ctx.label("Put pedestals on two pad footings under steel columns");
  },
});
