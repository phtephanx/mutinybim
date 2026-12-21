/**
 * Presentation flythrough: a scripted video tour for a planning review.
 *
 * Builds a small synthetic mixed-use block ("Riverside Commons": shops and a
 * fitness room on the ground floor, two floors of homes above, a pool deck
 * beside it), saves five realistic shots, and saves them as one flythrough:
 * an opening title card, the camera zooming in from the air, a pause on the
 * unit mix, the fitness room looking out over the pool, a walk past the dry
 * cleaner to the sandwich shop, captions on each shot, an end card and a
 * soundtrack.
 *
 * Nothing is rendered here. The flythrough is saved in the model as a 3D
 * view; in the editor open 3D, Render & Export, Flythrough, pick it, then
 * Preview or Export Flythrough (WebM with the soundtrack mixed in, or PNG
 * frames). Captions and title cards are burned into every frame.
 *
 * The soundtrack is an address, not a file in the model: use an https://
 * audio file whose host allows playback from your MutinyBIM site (CORS), or a
 * path your site serves. `/media/showcase-flythrough-theme.ogg` is the demo
 * server's synthetic theme (`npm run demo`). Without one the video is silent.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- presentation-flythrough`.
 */
import { defineScript, units, building, rendering } from "@permitzip/bim-script";

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const xyz = (x: number, y: number, z: number) => [ft(x), ft(y), ft(z)] as const;

/** 196 homes: 102 one-bedroom, 78 two-bedroom, 16 three-bedroom (synthetic). */
const UNIT_MIX = { "1BR": 102, "2BR": 78, "3BR": 16 } as const;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["view"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Saved a synthetic presentation flythrough with captions, title cards and a soundtrack." });
    ctx.label("Riverside Commons presentation flythrough: five realistic shots, captions, title cards and a soundtrack");

    // A 120 x 60 ft block: shops and fitness on the ground floor, homes on two floors above.
    const ground = building.level(ctx, { name: "Riverside Level 1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "Riverside Level 2", elevation: ft(16) });
    const l3 = building.level(ctx, { name: "Riverside Level 3", elevation: ft(27) });
    const box = [at(0, 0), at(120, 0), at(120, 60), at(0, 60)];
    building.walls(ctx, { level: ground, points: box, closed: true, thickness: units.in(10), height: ft(16) });
    building.walls(ctx, { level: l2, points: box, closed: true, thickness: units.in(8), height: ft(11) });
    building.walls(ctx, { level: l3, points: box, closed: true, thickness: units.in(8), height: ft(11) });
    // Ground floor: dry cleaner | sandwich shop | fitness (east end, glazed toward the pool).
    building.walls(ctx, { level: ground, points: [at(40, 0), at(40, 60)], thickness: units.in(5), height: ft(16) });
    building.walls(ctx, { level: ground, points: [at(80, 0), at(80, 60)], thickness: units.in(5), height: ft(16) });
    building.spaceInWalls(ctx, { level: ground, inside: at(20, 30), number: "101", name: "Dry cleaner" });
    building.spaceInWalls(ctx, { level: ground, inside: at(60, 30), number: "102", name: "Sandwich shop" });
    building.spaceInWalls(ctx, { level: ground, inside: at(100, 30), number: "103", name: "Fitness" });
    const deck = building.room(ctx, { level: ground, number: "104", name: "Pool deck", outline: [at(124, 0), at(170, 0), at(170, 60), at(124, 60)] });

    // An interactive low-body alternative to the fixed shots. Probe heights and step are measured from the floor.
    const deckWalk = rendering.walkthroughPreset(ctx, {
      roomId: deck, eyeHeight: units.m(1.2), lookDirectionDeg: 180,
      walkProfile: { bands: [units.mm(50), units.mm(450), units.mm(740), units.m(1.1)], maxStep: units.mm(13) },
    });

    // Five realistic shots. Each is a saved 3D view on its own, too.
    const aerial = rendering.realisticView(ctx, { name: "Shot 1 — Aerial", eye: xyz(-140, -160, 150), target: xyz(70, 30, 10), fovDeg: 40, lightingPreset: "afternoon" });
    const homes = rendering.realisticView(ctx, { name: "Shot 2 — Homes above the shops", eye: xyz(40, -90, 45), target: xyz(60, 30, 30), fovDeg: 45, lightingPreset: "afternoon" });
    const fitness = rendering.realisticView(ctx, { name: "Shot 3 — Fitness over the pool", eye: xyz(86, 30, 5.5), target: xyz(150, 30, 2), fovDeg: 60, lightingPreset: "afternoon" });
    const cleaner = rendering.realisticView(ctx, { name: "Shot 4 — Dry cleaner", eye: xyz(10, -24, 5.5), target: xyz(20, 10, 5), fovDeg: 55, lightingPreset: "afternoon" });
    const lunch = rendering.realisticView(ctx, { name: "Shot 5 — Sandwich shop", eye: xyz(52, -18, 5.5), target: xyz(60, 20, 5), fovDeg: 55, lightingPreset: "afternoon" });

    const total = UNIT_MIX["1BR"] + UNIT_MIX["2BR"] + UNIT_MIX["3BR"];
    const pct = (n: number) => `${Math.round((n / total) * 100)}%`;
    const flythrough = rendering.saveFlythrough(ctx, {
      name: "Riverside Commons — Presentation Flythrough",
      fps: 30,
      shots: [
        { view: aerial, caption: `Riverside Commons: ${total} homes over street-level shops` },
        { view: homes, travelSec: 5, holdSec: 2, caption: `Unit mix: ${total} units — 1BR ${pct(UNIT_MIX["1BR"])} / 2BR ${pct(UNIT_MIX["2BR"])} / 3BR ${pct(UNIT_MIX["3BR"])}` },
        { view: fitness, travelSec: 6, holdSec: 2, caption: "Fitness overlooks the pool deck" },
        { view: cleaner, travelSec: 6, caption: "Drop the dry cleaning on the way out" },
        { view: lunch, travelSec: 4, holdSec: 2, caption: "…and pick up a sandwich next door" },
      ],
      titleCards: [
        { title: "Riverside Commons", subtitle: "Mixed-use presentation · synthetic example", durationSec: 3 },
        { title: "Riverside Commons", subtitle: "Saved with rendering.saveFlythrough", durationSec: 2.5, atShot: "end" },
      ],
      soundtrack: { uri: "/media/showcase-flythrough-theme.ogg", title: "Showcase theme (synthetic)", volume: 0.7 },
    });

    const saved = rendering.flythroughs(ctx).find((f) => f.id === flythrough);
    ctx.report("Flythrough", {
      id: flythrough,
      deckWalk,
      durationSec: saved?.durationSec,
      shots: saved?.shots.map((s) => `${s.label}: ${s.caption}`),
      unitMix: UNIT_MIX,
    });
  },
});
