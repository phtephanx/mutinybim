// SPDX-License-Identifier: Apache-2.0
/**
 * A one-way office deck supported by two secondary beams that frame into a
 * W-shape girder. The explicit end-support parameters make the mid-span
 * girder connections unambiguous; the calc reads the existing Structural
 * gravity network and reports reactions through the supporting columns.
 *
 * Run locally with `npm run example -- secondary-beam-girder-load-path`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const { ft } = units;
const ORIGIN_FT = 500;
const at = (x: number, y: number) => ({ x: ft(ORIGIN_FT + x), y: ft(ORIGIN_FT + y) });

interface BeamResult {
  readonly id: string;
  readonly startReaction: { readonly dead: number; readonly live: number };
  readonly endReaction: { readonly dead: number; readonly live: number };
  readonly pointLoads: readonly { readonly sourceMemberId?: string; readonly from: string; readonly loadCase: string; readonly at: number; readonly load: number }[];
}

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Show how two secondary beams transfer service loads through a girder to columns on a sample office deck." },
  reads: { levels: true, kinds: ["beam", "column", "component", "slab"], calc: ["struct.gravity_load_path"] },
  parameters: {},
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const top = ft(12);
    const col = (mark: string, x: number, y: number) => {
      building.footing(ctx, { level, at: at(x, y), width: ft(4), depth: ft(4), thickness: ft(1), mark: `F-${mark}` });
      building.column(ctx, { level, at: at(x, y), width: ft(1), depth: ft(1), height: top, mark: `C-${mark}` });
    };
    col("G1", 0, 0);
    col("G2", 30, 0);
    col("B1", 10, 20);
    col("B2", 20, 20);

    const girder = building.beam(ctx, {
      level, from: at(0, 0), to: at(30, 0), section: "W16X26", grade: "A992",
      elasticModulus: units.of("stress", 29_000, "ksi"), baseOffset: top, mark: "G1",
    });
    const secondary = [
      building.beam(ctx, { level, from: at(10, 0), to: at(10, 20), section: "W16X26", grade: "A992", elasticModulus: units.of("stress", 29_000, "ksi"), baseOffset: top, mark: "B1" }),
      building.beam(ctx, { level, from: at(20, 0), to: at(20, 20), section: "W16X26", grade: "A992", elasticModulus: units.of("stress", 29_000, "ksi"), baseOffset: top, mark: "B2" }),
    ];
    for (const id of secondary) ctx.edit({ type: "set_element_values", elementIds: [id], values: { "struct.start_support": girder } });

    building.floor(ctx, {
      level,
      points: [at(0, 0), at(30, 0), at(30, 20), at(0, 20)],
      thickness: units.in(6),
      classId: "struct.floor_deck",
      spanDirectionDeg: 0,
      occupancy: "office_space",
      baseOffset: top,
      mark: "D-1",
    });

    const answer = ctx.calc({ calc: "struct.gravity_load_path", inputs: {} });
    if (!answer.ok) throw new Error(answer.reason);
    const detail = answer.run.detail as { readonly beams: readonly BeamResult[] };
    const beams = new Map(detail.beams.map((beam) => [beam.id, beam]));
    const girderResult = beams.get(girder);
    if (!girderResult) throw new Error("The Structural gravity load path did not analyze G1.");
    const incoming = girderResult.pointLoads.filter((point) => point.sourceMemberId !== undefined && secondary.includes(point.sourceMemberId));
    if (!secondary.every(id => ["dead", "live"].every(loadCase => incoming.some(p => p.sourceMemberId === id && p.loadCase === loadCase)))) throw new Error("The secondary reactions were not transferred to G1.");
    ctx.report("Secondary beams framing into G1", {
      basis: "Unfactored member self-weight and office live load. No deck or footing self-weight, load combinations or continuity.",
      girder: {
        startReactionN: girderResult.startReaction.dead + girderResult.startReaction.live,
        endReactionN: girderResult.endReaction.dead + girderResult.endReaction.live,
        incomingReactions: incoming.map((point) => ({ from: point.from, loadCase: point.loadCase, stationM: point.at, forceN: point.load })),
      },
    });
    ctx.label(`G1 receives ${incoming.length} transferred reaction components from two secondary beams`);
  },
});
