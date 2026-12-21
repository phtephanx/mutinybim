// SPDX-License-Identifier: Apache-2.0
/**
 * One railing all the way round a deck, and one round a light well in it.
 *
 * `building.railing({ points, closed: true })` runs a railing on round from
 * its last corner back to its first: one continuous railing with one post
 * at every corner, not one railing per side. A last point equal to the
 * first means the same thing.
 *
 * This script draws a 28 x 18 ft deck 30 in. above Level 1 with a 6 x 10 ft
 * light well, a picket railing round the deck (`closed: true`) and a glass
 * guard round the well (its first corner repeated last), both standing on
 * the deck's top. It reports each railing's corners and length and the
 * deck's net area: 92 ft and 32 ft of railing, 444 SF of deck.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- closed-railing-deck`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const ft = units.ft;
// Far outside the Showcase campus and the other examples.
const X0 = 900;
const Y0 = 900;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["slab", "architecture.railing"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const level = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const deckTop = units.in(30);

    const well = rect(16, 4, 22, 14);
    const deck = building.floor(ctx, { level, points: rect(0, 0, 28, 18), holes: [well], thickness: units.in(6), baseOffset: deckTop, mark: "DECK-1" });
    // All the way round the deck: one railing, a post at each corner.
    const fence = building.railing(ctx, { level, points: rect(0, 0, 28, 18), closed: true, style: "picket", height: units.in(42), postSpacing: ft(6), baseOffset: deckTop });
    // Round the light well: the first corner repeated last closes it too.
    const guard = building.railing(ctx, { level, points: [...well, well[0]!], style: "glass", height: units.in(42), baseOffset: deckTop });

    // A railing keeps its path as plan points in mm; a closed one repeats its first point last.
    const path = (id: string) => (ctx.model.get(id) as { points?: readonly { x: number; y: number }[] }).points ?? [];
    const railing = (id: string) => {
      const pts = path(id);
      const mm = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y), 0);
      return { id, corners: pts.length - 1, closed: pts[0]!.x === pts[pts.length - 1]!.x && pts[0]!.y === pts[pts.length - 1]!.y, lengthFt: Math.round((mm / 304.8) * 100) / 100 };
    };
    const area = building.planArea(ctx, deck);
    ctx.report("Deck railings", { fence: railing(fence), guard: railing(guard), deckNetSf: Math.round(units.in_(area.netArea, "ft2") * 100) / 100 });
    ctx.note({ publicNote: "A closed railing round a deck and round a light well in it." });
    ctx.label("Closed railings: round a deck and round its light well");
  },
});
