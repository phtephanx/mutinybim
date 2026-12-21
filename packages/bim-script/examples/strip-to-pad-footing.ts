import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["component"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Link strip footings to the pad they run into. Geometry and quantities only: the link is not a merge and states nothing about load transfer or structural continuity." });
    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const seat = units.in(-12);
    // A 6 x 6 ft pad, 24 in. thick, and two 2 ft wide strips, 12 in. thick, running into it from the east and the north (a T and an L).
    const pad = building.footing(ctx, { level, at: p(10, 10), width: units.ft(6), depth: units.ft(6), thickness: units.in(24), baseOffset: seat, mark: "F1" });
    const east = building.footing(ctx, { level, at: p(22, 10), width: units.ft(20), depth: units.ft(2), thickness: units.in(12), baseOffset: seat, mark: "WF1" });
    const north = building.footing(ctx, { level, at: p(10, 22), width: units.ft(2), depth: units.ft(20), thickness: units.in(12), baseOffset: seat, mark: "WF2" });
    // A deeper strip from the west: 30 in. thick, so the 6 in. below the pad's bottom stays the strip's.
    const west = building.footing(ctx, { level, at: p(-1, 10), width: units.ft(20), depth: units.ft(2), thickness: units.in(30), baseOffset: seat, mark: "WF3" });
    const a = building.buttFooting(ctx, { strip: east, to: [pad] });
    const b = building.buttFooting(ctx, { strip: north, to: [pad] });
    const c = building.buttFooting(ctx, { strip: west, to: [pad] });
    const cuft = (mm3: number) => Math.round((mm3 / 28316846.592) * 100) / 100;
    ctx.report("Strip concrete after the pad is taken out (cu ft)", { WF1: cuft(a.volumeMm3), WF2: cuft(b.volumeMm3), WF3: cuft(c.volumeMm3) });
    ctx.label("Strip footings linked to a pad, each keeping its own row and no concrete counted twice");
  },
});
