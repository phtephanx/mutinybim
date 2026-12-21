// SPDX-License-Identifier: Apache-2.0
/**
 * A guard round a curved balcony and a rail round a fountain: railings of
 * many points, each one railing.
 *
 * A curve is drawn as a path of many short sides. `building.railing` takes
 * a path of up to 512 points, so a guard along a half-round balcony or a
 * rail round a round basin is one continuous railing with a post at every
 * corner, never pieces with doubled posts at each joint.
 *
 * This script draws a half-round balcony 10 ft deep, 30 in. above Level 1,
 * with a glass guard along its curved edge (49 points, open at the wall),
 * and a picket rail round a round basin in front of it (40 corners,
 * `closed: true`). It reports each railing's points and length: 31.41 ft
 * of guard and 18.83 ft of rail.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- curved-balcony-railing`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const ft = units.ft;
// Far outside the Showcase campus and the other examples.
const X0 = 1200;
const Y0 = 1200;

/** `n` points round a circle of `radius` ft about (`cx`, `cy`) ft, counter-clockwise from `fromDeg` through `spanDeg`. */
const arc = (n: number, radius: number, cx: number, cy: number, fromDeg = 0, spanDeg = 360) => {
  const step = spanDeg === 360 ? spanDeg / n : spanDeg / (n - 1);
  return Array.from({ length: n }, (_, i) => {
    const t = ((fromDeg + step * i) * Math.PI) / 180;
    return { x: ft(X0 + cx + radius * Math.cos(t)), y: ft(Y0 + cy + radius * Math.sin(t)) };
  });
};

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["slab", "architecture.railing"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const level = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const deckTop = units.in(30);

    // The balcony's curved edge: a half circle of 10 ft radius in 48 sides, its straight back on the wall.
    const edge = arc(49, 10, 0, 0, 0, 180);
    building.floor(ctx, { level, points: edge, thickness: units.in(6), baseOffset: deckTop, mark: "BAL-1" });
    // A glass guard along the whole curve: one railing through all 49 points.
    const guard = building.railing(ctx, { level, points: edge, style: "glass", height: units.in(42), baseOffset: deckTop });
    // A rail round a 3 ft radius basin in front of it: one closed railing round 40 corners.
    const rail = building.railing(ctx, { level, points: arc(40, 3, 0, -8), closed: true, style: "picket", height: units.in(36) });

    // A railing keeps its path as plan points in mm; a closed one repeats its first point last.
    const railing = (id: string) => {
      const pts = (ctx.model.get(id) as { points?: readonly { x: number; y: number }[] }).points ?? [];
      const mm = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y), 0);
      const closed = pts.length > 3 && pts[0]!.x === pts[pts.length - 1]!.x && pts[0]!.y === pts[pts.length - 1]!.y;
      return { id, points: closed ? pts.length - 1 : pts.length, closed, lengthFt: Math.round((mm / 304.8) * 100) / 100 };
    };
    ctx.report("Curved railings", { guard: railing(guard), rail: railing(rail) });
    ctx.note({ publicNote: "A glass guard along a half-round balcony and a picket rail round a round basin, each one railing." });
    ctx.label("Curved railings: a half-round balcony guard and a basin rail");
  },
});
