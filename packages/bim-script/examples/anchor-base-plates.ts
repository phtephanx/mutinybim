// SPDX-License-Identifier: Apache-2.0
/**
 * Base plates with anchor rods: modeled, scheduled and checked, never designed.
 *
 * Three assemblies on pad footings. Every size, rod diameter, length and
 * embedment below is a number this script types; the kit picks none and
 * computes none from a load. This models steel and concrete geometry. It is
 * not an anchor design, a base plate design or a check against any code.
 *
 * - BP1: a 16 x 12 x 1 in. plate under an 8 x 8 in. column, four 3/4 in. rods in a
 *   2 x 2 rectangular pattern 10 x 6 in. apart, 18 in. long, 12 in. embedded.
 * - BP2: a 14 x 14 x 3/4 in. plate turned 45 degrees, rods from edge distances
 *   (3 x 2 pattern, 2 in. from the plate edges), on a pedestal wide enough for
 *   its turned corners.
 * - BP3: a custom arrangement of three rods at stated coordinates, on a 12 in.
 *   square footing narrower than its 16 in. plate. That is a warning to look
 *   at, not an error: the report lists it.
 *
 * The Anchor Rod Schedule and the Base Plate Schedule are separate views of
 * the same assemblies. Plate volume and weight come from the plate's own
 * geometry (net of its holes, at steel's nominal density), not from a table.
 * Anything the kit refuses (a hole smaller than its rod, a rod off the plate,
 * two rods in one place, embedment longer than the rod) says why and draws
 * nothing.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- anchor-base-plates`.
 */
import { anchorage, building, defineScript, documents, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other structural examples.
const X0 = 940;
const Y0 = 700;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const l1 = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // Pedestals: ordinary pad footings here; any element id works as the support.
    building.footing(ctx, { id: "anc-f1", level: l1, at: at(0, 0), width: ft(3), depth: ft(3), thickness: inch(24), mark: "F1" });
    building.footing(ctx, { id: "anc-f2", level: l1, at: at(10, 0), width: ft(3), depth: ft(3), thickness: inch(24), mark: "F2" });
    building.footing(ctx, { id: "anc-f3", level: l1, at: at(20, 0), width: ft(1), depth: ft(1), thickness: inch(24), mark: "F3" });

    // A column on the first plate: its base sits on the plate's top.
    building.column(ctx, { id: "anc-c1", level: l1, at: at(0, 0), width: inch(8), depth: inch(8), height: ft(10), baseOffset: inch(1), mark: "C1" });

    anchorage.assembly(ctx, {
      id: "anc-bp1", level: l1, at: at(0, 0),
      plate: { width: inch(16), depth: inch(12), thickness: inch(1), holeDiameter: inch(1), mark: "BP1", material: "plate, as specified" },
      rods: { diameter: inch(0.75), length: inch(18), embedment: inch(12), mark: "AR1", material: "rod, as specified", count: 4, pattern: { nx: 2, ny: 2, spacingX: inch(10), spacingY: inch(6) } },
      column: "anc-c1", support: "anc-f1",
    });

    anchorage.assembly(ctx, {
      id: "anc-bp2", level: l1, at: at(10, 0), rotationDeg: 45,
      plate: { width: inch(14), depth: inch(14), thickness: inch(0.75), holeDiameter: inch(1), mark: "BP2" },
      rods: { diameter: inch(0.75), length: inch(16), embedment: inch(10), mark: "AR2", pattern: { nx: 3, ny: 2, edgeX: inch(2), edgeY: inch(2) } },
      support: "anc-f2",
    });

    anchorage.assembly(ctx, {
      id: "anc-bp3", level: l1, at: at(20, 0),
      plate: { width: inch(16), depth: inch(12), thickness: inch(1), holeDiameter: inch(1), mark: "BP3" },
      rods: { diameter: inch(0.75), length: inch(18), embedment: inch(12), mark: "AR3", coordinates: [{ x: inch(-5), y: inch(0) }, { x: inch(0), y: inch(3) }, { x: inch(5), y: inch(-3) }], count: 3 },
      support: "anc-f3",
    });

    anchorage.schedules(ctx, { anchorRods: "anc-sched-rods", basePlates: "anc-sched-plates" });

    const plates = documents.scheduleRows(ctx, "anc-sched-plates");
    const rods = documents.scheduleRows(ctx, "anc-sched-rods");
    ctx.report("Schedules", {
      basePlates: plates.rows.map((r) => r.display),
      anchorRods: rods.rows.map((r) => r.display),
      findings: ["anc-bp1", "anc-bp2", "anc-bp3"].map((id) => ({ id, findings: anchorage.findings(ctx, id).map((f) => `${f.severity}: ${f.message}`) })),
    });
    ctx.note({ publicNote: "Model base plates and anchor rods from stated sizes. Nothing is designed or checked against a capacity." });
    ctx.label("Base plates and anchor rods: two schedules, three assemblies, one warning to review");
  },
});
