/**
 * Conceptual steel on its analytical centerlines. A small bay: four steel
 * columns, two girders between their faces and a filler beam between the
 * girders, each stopping short for its connection. Nothing states a catalogue
 * section: `material.id: "steel"` is enough.
 *
 * The filler beam first stops 9 in. short of one girder. The structure check
 * reports it under `struct.steel_connectivity`, not as a short precast seat.
 * The script runs it to the girder and checks again.
 *
 * Statements a model can make when geometry isn't enough, as beam values:
 * - `struct.end_condition_start` / `_end`: "seated" (measure the seat with
 *   `struct.bearing_length`) or "free" (a cantilever or open end);
 * - `struct.start_support` / `struct.end_support`: the id of the support, when two are
 *   plausible. The configured tolerance still applies to named supports.
 * - `struct.separation_group`: members of different names never connect.
 *
 * A connected end says nothing about moment restraint, capacity or the
 * connection's design.
 *
 * Run locally with `npm run example -- steel-connectivity-check`.
 */
import { building, checks, defineScript, equipment, parts, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "wall", "slab", "element_type", "part", "part_type"] },
  parameters: {},
  notes: { publicNote: "Check a conceptual steel bay's connectivity, then run the short filler beam to its girder." },
  run(ctx) {
    // Far from anything else, so it also runs on a model that already has a building (the Showcase).
    const X = 700, Y = 0;
    const at = (x: number, y: number) => ({ x: ft(X + x), y: ft(Y + y) });
    const l1 = building.level(ctx, { name: "ST Level 1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "ST Level 2", elevation: ft(12) });

    const column = (mark: string, x: number, y: number) =>
      building.column(ctx, { level: l1, topLevel: l2, at: at(x, y), width: inch(10), depth: inch(10), columnMaterial: "steel", mark });
    const steel = (mark: string, from: readonly [number, number], to: readonly [number, number], values: Record<string, string> = {}) =>
      building.beam(ctx, { level: l2, from: at(from[0], from[1]), to: at(to[0], to[1]), width: inch(6), depth: inch(16), values: { "material.id": "steel", ...values }, mark });

    const members = [
      column("SC-1", 0, 0), column("SC-2", 20, 0), column("SC-3", 0, 12), column("SC-4", 20, 12),
      steel("SG-1", [0.5, 0], [19.5, 0]),
      steel("SG-2", [0.5, 12], [19.5, 12]),
      // A cantilever past SC-4, said to be free at its tip.
      steel("SB-2", [20.5, 12], [24, 12], { "struct.end_condition_end": "free" }),
    ];
    let filler = steel("SB-1", [7, 4 / 12], [7, 11]);

    const structure = () => checks.clashReport(ctx, { ids: [...members, filler], types: ["structure"], detail: "full" });
    ctx.report("Before: structure against structure", structure());

    // A nominated part can touch the beam without proving a connection to the girder.
    const post = parts.part("Temporary post", { type: "6 x 6 in.", category: "generic", hosting: "free" });
    post.box({ length: inch(6), width: inch(6), height: inch(128) });
    const typeId = ctx.id("candidate-post");
    ctx.edit({ type: "save_part_types", label: "Review post", types: [{ typeId, definition: post.build() }] });
    const candidate = equipment.place(ctx, { level: l1, type: typeId, at: at(7, 11), mark: "P1" });
    const review = checks.clashes(ctx, { ids: [...members, filler, candidate.id], onlyRules: ["struct.steel_connectivity"],
      ruleParams: { "struct.beam_end_unsupported": { candidate_part_ids: [candidate.id] } } });
    ctx.report("Review the candidate separately", review.map((f) => [f.severity, f.message]));

    ctx.edit({ type: "delete_elements", ids: [filler, candidate.id], policy: "disconnect" });
    filler = steel("SB-1A", [7, 4 / 12], [7, 12 - 4 / 12]);
    ctx.report("After: structure against structure", structure());
    ctx.label("Check steel connectivity");
  },
});
