// SPDX-License-Identifier: Apache-2.0
/**
 * A railing of many pieces keeps each piece's own shape.
 *
 * A part type's simple geometry can hold several solids, each pushed along
 * its own direction (`parts.pieceAlong`): upright posts, a level or sloped
 * rail, balusters. An IFC railing the file draws as separate solids comes in
 * the same way, one part of all its exact pieces (or stays linked, saying
 * which piece isn't one). The 3D view, sections, clash, mesh export and IFC
 * export all read each piece where it is, never the box around the railing.
 *
 * This script saves a stair railing that climbs 30° over 3 m (two posts, a
 * 50 mm rail on the slope and three balusters), places it, and runs two
 * 2 in. pipes across it:
 *
 * - SR-1 under the rail, between a post and a baluster: inside the railing's
 *   box, clear of every piece. No clash.
 * - SR-2 through the rail: a hard clash.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- railing-pieces`.
 */
import { building, checks, defineScript, equipment, parts, routes, units } from "@permitzip/bim-script";

const { mm, in: inch } = units;
// Far from the Showcase campus and the other examples.
const X0 = 918_000;
const Y0 = 646_000;
const TYPE = "example.stair-railing";
const RISE = Math.tan(Math.PI / 6);
/** A square section `w` across, centred on the line it is pushed along. */
const square = (w: number): [number, number][] => [[-w / 2, -w / 2], [w / 2, -w / 2], [w / 2, w / 2], [-w / 2, w / 2]];
/** A post `w` square standing `h` tall from (x, 0, z). */
const post = (x: number, z: number, w: number, h: number) => parts.pieceAlong({ x: mm(x), y: mm(0), z: mm(z) }, { x: mm(x), y: mm(0), z: mm(z + h) }, square(w));

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { id: "railing-pieces-level", name: "Railing pieces example level", elevation: mm(0) });
    const geometry = [
      post(0, 0, 50, 1000),
      post(3000, 3000 * RISE, 50, 1000),
      // The rail climbs from the first post's top to the second's, its 50 mm section square across the slope.
      parts.pieceAlong({ x: mm(0), y: mm(0), z: mm(1000) }, { x: mm(3000), y: mm(0), z: mm(1000 + 3000 * RISE) }, square(50)),
      ...[750, 1500, 2250].map((x) => post(x, x * RISE, 20, 950)),
    ];
    ctx.edit({
      type: "save_part_types",
      label: "A stair railing of posts, a sloped rail and balusters",
      types: [{
        typeId: TYPE,
        definition: {
          familyName: "Stair railing", typeName: "30 degree, 3 m", category: "generic",
          typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
          geometry,
          symbol: [{ kind: "line", from: [0, 0], to: [3000, 0] }],
          tagFields: ["mark"],
          source: { kind: "script", key: "railing-pieces" },
        },
      }],
    });
    const railing = equipment.place(ctx, { level, type: TYPE, at: { x: mm(X0), y: mm(Y0) }, mark: "SR" });

    const pipe = (mark: string, x: number, z: number) =>
      routes.along(ctx, {
        level, domain: "pipe", size: routes.pipe(inch(2), "copper"), height: mm(z),
        system: { id: `railing-pieces-${mark}`, kind: "domestic_cold_water", name: mark },
        points: [{ x: mm(X0 + x), y: mm(Y0 - 800) }, { x: mm(X0 + x), y: mm(Y0 + 800) }],
      }).segment(1);
    // At x = 400 the rail's underside is about 1,202 mm up; the pipe's top is about 1,130.
    const under = pipe("SR-1", 400, 1100);
    // At x = 1200 the rail's middle line is about 1,693 mm up.
    const through = pipe("SR-2", 1200, 1000 + 1200 * RISE);

    const hard = (id: string) => checks.clashes(ctx, { ids: [id], types: ["hard"], involving: true }).filter((f) => f.elementIds.includes(railing.id));
    ctx.report("Stair railing of pieces", {
      pieces: geometry.length,
      "sloped pieces": geometry.filter((g) => g.kind === "oriented_extrusion").length,
      "SR-1 under the rail": hard(under).length,
      "SR-2 through the rail": hard(through).length,
    });
    ctx.note({ publicNote: "Build a railing of posts, a sloped rail and balusters, and check pipes against each piece, not the railing's box." });
    ctx.label("A railing of pieces: a sloped stair rail, a pipe under it and one through it");
  },
});
