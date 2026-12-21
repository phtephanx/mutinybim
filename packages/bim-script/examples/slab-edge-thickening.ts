// SPDX-License-Identifier: Apache-2.0
/**
 * Turned-down and thickened slab edges, measured without counting concrete twice.
 *
 * `building.slabEdge` hangs a band of concrete below a slab's underside along
 * one or more of its outline edges: `width` wide inside the edge, `depth`
 * below the underside, rectangular or tapered to a narrower `bottomWidth`.
 * A run of edges is mitred at each corner it turns, convex or reflex. The
 * slab's thickness and outline do not change, so a reader of them (a thermal
 * model, a structural check) sees the slab it always did; its `qto.volume`
 * gains the edge concrete, and `qto.volume_edge_thickening` is the edge
 * concrete alone. The band is below the slab, so the two never overlap.
 *
 * This script draws a synthetic L-shaped floor, 40 x 30 ft overall with a
 * 24 x 14 ft notch, 6 in. thick (864 SF, 432 CF), and turns down three runs:
 * ts1: the south and east edges (a convex corner), 12 in. wide, 24 in. deep;
 * ts2: the two edges round the notch's inner corner (a reflex corner), 10 in.
 * wide, 20 in. deep; and ts3: the west edge, tapering from 12 in. to 6 in.
 * over 24 in. Runs ts1 and ts2 meet at a corner of the outline with different
 * widths, and ts3 meets ts1 at another: each pair ends on that corner's
 * mitre, so no concrete is counted twice. It reads `building.slabEdges` for
 * the slab's own volume, the edges' alone and the total, in cubic feet.
 *
 * An edit to the slab's outline carries the edges with it (`set_element_placement`
 * rebinds them). If an edge is cut away, its thickening stays on the slab,
 * unbound and unmeasured, and `building.slabEdges` says so, until the edge
 * returns or `building.removeSlabEdge` removes it.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- slab-edge-thickening`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other examples.
const X0 = 1100;
const Y0 = 900;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["slab"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const level = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // Edges as drawn: 0 south, 1 east, 2 and 3 round the notch's inner corner, 4 north of the tall wing, 5 west.
    const floor = building.floor(ctx, {
      level,
      points: [at(0, 0), at(40, 0), at(40, 16), at(16, 16), at(16, 30), at(0, 30)],
      thickness: inch(6),
      mark: "TD-1",
    });
    building.slabEdge(ctx, floor, { id: "ts1", edge: 0, edges: 2, width: inch(12), depth: inch(24) });
    building.slabEdge(ctx, floor, { id: "ts2", edge: 2, edges: 2, width: inch(10), depth: inch(20) });
    building.slabEdge(ctx, floor, { id: "ts3", edge: 5, width: inch(12), depth: inch(24), profile: "tapered", bottomWidth: inch(6) });

    const cf = (m: Parameters<typeof units.in_>[0]) => Math.round(units.in_(m, "ft3") * 100) / 100;
    const read = building.slabEdges(ctx, floor);
    ctx.report("Turned-down edges", {
      slabCf: cf(read.slabVolume),
      edgesCf: cf(read.thickeningVolume),
      totalCf: cf(read.totalVolume),
      edges: read.thickenings.map((t) => ({ id: t.id, profile: t.profile, state: t.state, drawnEdges: t.edges, cf: cf(t.volume) })),
    });
    ctx.note({ publicNote: "Turned down three runs of an L-shaped slab's edges with building.slabEdge and read the slab, the edges and the total with building.slabEdges." });
    ctx.label("Turned-down slab edges: convex, reflex and tapered, measured once");
  },
});
