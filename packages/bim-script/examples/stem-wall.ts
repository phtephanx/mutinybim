// SPDX-License-Identifier: Apache-2.0
// Concrete stem walls on continuous footings: a closed perimeter of four footings, then one wall on each.
// Each wall's base follows its footing's top, so the wall stays on the footing if the footing moves. The wall is
// narrower than the footing, and neighbouring walls meet at a shared corner so corner concrete is counted once.
// The footing is only read, never moved or resized. f'c and reinforcement stay blank unless the engineer enters
// them; the sizes below are synthetic demonstration values, not a design.
import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["component", "wall", "element_type"] },
  parameters: {},
  notes: { publicNote: "Draw four continuous footings in a rectangle and stand a 10 inch concrete stem wall on each, joined at the corners." },
  run(ctx) {
    const level = building.level(ctx, { id: "EXAMPLE-STEM-L1", name: "Stem wall example", elevation: units.ft(0) });
    // 24 in wide, 12 in thick footings whose tops are 8 in below the level. South and north run past the corners.
    const footing = (id: string, at: { x: number; y: number }, length: number, rotationDeg: number, mark: string) =>
      building.footing(ctx, { id, level, at: { x: units.ft(at.x), y: units.ft(at.y) }, width: units.ft(length), depth: units.in(24), thickness: units.in(12), rotationDeg, baseOffset: units.in(-8), classId: "struct.footing", mark });
    const south = footing("cf-s", { x: 12, y: 0 }, 26, 0, "CF1");
    const east = footing("cf-e", { x: 24, y: 8 }, 18, 90, "CF2");
    const north = footing("cf-n", { x: 12, y: 16 }, 26, 0, "CF3");
    const west = footing("cf-w", { x: 0, y: 8 }, 18, 90, "CF4");
    // The east and west reference runs reach both corners. Their concrete stops at the two through strips.
    for (const strip of [east, west]) building.buttFooting(ctx, { strip, to: [south, north] });
    const walls = building.stemWallRun(ctx, { id: "sw", footings: [south, east, north, west], closed: true, thickness: units.in(10), height: units.ft(3), mark: "SW" });
    // One wall may be fixed instead: it keeps its own elevation and reports it if its footing moves.
    building.setWallSupport(ctx, { wall: walls[0] ?? "", footing: south, associative: false });
    const status = building.wallSupport(ctx, walls[0] ?? "");
    ctx.report("Stem walls", { walls: walls.length, southWall: status.state, note: "Each wall stands on its footing top and is narrower than the footing. Use building.setWallSupport with associative: true to make it follow the footing again, or footing: null to free it. Strength and reinforcement are the engineer's to enter." });
    ctx.label("Draw a perimeter of footings and stem walls");
  },
});
