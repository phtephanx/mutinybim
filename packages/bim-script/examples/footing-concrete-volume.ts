// SPDX-License-Identifier: Apache-2.0
/**
 * Concrete volume of footings of every kind, read from a schedule.
 *
 * A pad footing has a body and a volume even with no thickness stated (an
 * assumed 18 in.). Any other footing (a strip or wall footing, or one brought
 * in from another tool's IFC file, which comes in with its file's depth as its
 * thickness) is drawn and measured from its stated thickness only. This
 * script draws three footings below Level 1 and reads a footing concrete
 * schedule (`qto.volume` on `struct.footing`, in cubic yards, with a total):
 *
 * - FV-P1: a 5 x 5 ft pad footing, 24 in. thick: 5 x 5 x 2 / 27 = 1.85 yd3.
 * - FV-S1: a 30 ft strip footing, 2 ft wide, 12 in. thick
 *   (`classId: "struct.footing"`): 30 x 2 x 1 / 27 = 2.22 yd3.
 * - FV-S2: a 20 ft strip footing with no thickness yet: no body and a blank
 *   volume, never an assumed one.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- footing-concrete-volume`.
 */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other takeoff examples.
const X0 = 860;
const Y0 = 760;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
const M3_PER_YD3 = 0.764554857984;
// Its own name: Showcase S-505 already has a "Footing Concrete Takeoff" view.
const SCHEDULE = "Footing Concrete Example";

export default defineScript({
  kind: "layout",
  // A schedule reads the whole model (it resolves rooms, openings and types), so read it all.
  reads: { all: true },
  run(ctx) {
    const l1 = ctx.model.levels().find((l) => l.kind === "level" && l.name === "Level 1")?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // A pad footing (`struct.footing_pad`, the default) under a column, top of footing 8 in. below the slab.
    building.footing(ctx, { level: l1, at: at(0, 0), width: ft(5), thickness: inch(24), baseOffset: inch(-8), material: "architecture.concrete_slab", mark: "FV-P1" });
    // Strip footings: the footing class itself, as long as the wall they carry.
    building.footing(ctx, { level: l1, at: at(20, 0), width: ft(30), depth: ft(2), thickness: inch(12), baseOffset: inch(-8), classId: "struct.footing", material: "architecture.concrete_slab", mark: "FV-S1" });
    building.footing(ctx, { level: l1, at: at(20, 10), width: ft(20), depth: ft(2), baseOffset: inch(-8), classId: "struct.footing", mark: "FV-S2" });

    documents.schedule(ctx, {
      name: SCHEDULE,
      classes: ["struct.footing"],
      columns: [
        "mark",
        { id: "thickness", kind: "field", path: "thickness", heading: "THICKNESS", unit: "in" },
        { id: "qto.volume", kind: "field", path: "qto.volume", heading: "CONCRETE", unit: "yd3", total: true },
      ],
      filters: [{ path: "mark", op: "contains", value: "FV-" }],
      sort: ["mark"],
      totals: true,
    });

    const read = documents.scheduleRows(ctx, SCHEDULE);
    const yd3 = (m3: unknown) => (typeof m3 === "number" ? Math.round((m3 / M3_PER_YD3) * 100) / 100 : null);
    ctx.report("Footing concrete takeoff", {
      rows: read.rows.map((r) => ({ mark: r.cells["mark"], cubicYards: yd3(r.cells["qto.volume"]) })),
      totalCubicYards: yd3(read.totals["qto.volume"]),
    });
    ctx.note({ publicNote: "Draw a pad and strip footings and read their concrete volume from a footing schedule." });
    ctx.label("Footing concrete takeoff: a pad footing, a strip footing, and a strip footing with no thickness yet");
  },
});
