// SPDX-License-Identifier: Apache-2.0
/**
 * Tap a branch right above a beam datum on a riser (#1251).
 *
 * A supply riser rises from Level 1 through the "U.S. 2ND FLOOR BEAM" datum
 * (2 ft below the next story up) and on through that story. A riser is cut only where it passes a building
 * story, so it runs through the beam datum as one piece and a branch can be
 * tapped 6 in. above the datum line. (Before, every datum cut the riser, and
 * the takeoff end clearance kept branches about a foot clear of it.)
 *
 * The datum reads from its name: underside, bottom and top-of names ("U.S.",
 * "B.O.", "T.O.", "TOS", "BOS"), beams, joists, trusses, bearings, ceilings
 * and roofs. A level whose name reads as a story can be marked a datum with
 * `building.setBuildingStory` (here, a pipe rack); `true` marks a datum-named
 * level a story, and `null` goes back to its name.
 *
 * Synthetic, on its own system, far outside the building, so it runs on any
 * model. Run it: `npm run example -- riser-datum-taps`.
 */
import { building, defineScript, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus.
const at = (x: number, y: number) => ({ x: units.mm(300_000 + x * 304.8), y: units.mm(300_000 + y * 304.8) });

export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting"] },
  parameters: {
    tap_above_datum: { type: "quantity", kind: "length", unit: "in", label: "Branch height above the beam datum", default: inch(6) },
  },
  run(ctx, v) {
    const level1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    // The next building story up: the model's own (Showcase's Level 2 at 12 ft), else a Level 2 at 13 ft.
    const above = ctx.model.levels()
      .filter((l) => l.elevationMm > 0 && building.isBuildingStory(ctx, l.id))
      .sort((a, b) => a.elevationMm - b.elevationMm)[0];
    const storyMm = above?.elevationMm ?? 13 * 304.8;
    if (!above) building.level(ctx, { name: "Level 2", elevation: ft(13) });
    // The beam underside, 2 ft below that story: its name reads as a datum.
    const datumMm = storyMm - 2 * 304.8;
    const beam = building.level(ctx, { name: "U.S. 2ND FLOOR BEAM", elevation: units.mm(datumMm) });
    const rack = building.level(ctx, { name: "Pipe Rack", elevation: ft(8) });
    // "Pipe Rack" reads as a story from its name; it is a datum.
    building.setBuildingStory(ctx, rack, false);

    const system = { id: ctx.id("riser-datum-sa"), kind: "supply_air" as const, name: "Riser datum demo" };
    const base = { level: level1, domain: "duct" as const, system };
    // 12" round supply at 7 ft, rising at x = 10 ft through the rack, the beam datum and the story above to 4 ft over it, then on east.
    const riser = routes.along(ctx, {
      ...base, id: "demo-riser-datum", size: routes.round(inch(12)), height: ft(7),
      points: [at(0, 0), at(10, 0), { ...at(10, 0), height: units.mm(storyMm + 4 * 304.8) }, at(20, 0)],
    });
    // Heights of a piece's ends above Level 1, and the floor it is filed under.
    const heightOf = (id: string, key: "start" | "end") => Number(Reflect.get(Reflect.get(ctx.model.get(id), key) as object, "z"));
    const floorOf = (id: string) => String(Reflect.get(Reflect.get(ctx.model.get(id), "partition") as object, "level"));
    const pieces: string[] = [];
    for (let n = 1; ctx.model.find(riser.segment(n)); n++) pieces.push(riser.segment(n));
    const plumb = pieces.filter((id) => Math.abs(heightOf(id, "start") - heightOf(id, "end")) > 1);
    const tapHeightMm = datumMm + units.in_(v.tap_above_datum, "mm");
    const host = plumb.find((id) => Math.min(heightOf(id, "start"), heightOf(id, "end")) < tapHeightMm && Math.max(heightOf(id, "start"), heightOf(id, "end")) > tapHeightMm);
    if (!host) throw new Error("No riser piece at the tap height");

    // Draw on the beam datum, then name the riser piece on Level 1 that spans the open end.
    const branch = routes.along(ctx, {
      ...base, id: "demo-riser-datum-branch", level: beam, size: routes.round(inch(8)), height: v.tap_above_datum,
      points: [at(10, 4), at(10, 8)],
    });
    routes.connectInto(ctx, { from: [{ elementId: branch.segment(1), port: "start" }], into: host });

    ctx.report("Riser through the beam datum", {
      beamDatumIsStory: building.isBuildingStory(ctx, beam),
      pipeRackIsStory: building.isBuildingStory(ctx, rack),
      riserPieces: plumb.length,
      // One piece per building story the riser runs through: Level 1, then the story above.
      riserFloors: plumb.map(floorOf),
      branchHostedOn: host,
    });
    ctx.note({ publicNote: "Route a riser through a beam datum and tap a branch just above it; the riser is cut only at building stories." });
    ctx.label("Tap a branch just above a beam datum on a riser");
  },
});
