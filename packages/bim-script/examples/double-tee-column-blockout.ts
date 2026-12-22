// SPDX-License-Identifier: Apache-2.0
/**
 * A continuous column up through the joint between two double tees, each
 * tee's flange blocked out round it.
 *
 * In a precast parking deck a column added between girder lines (one that
 * carries a pool over a garage, say) rises through the joint between two
 * tees. The precaster blocks out each tee's flange round it. Drawn as one
 * continuous column through two whole tees, the structure check reports it
 * as a clash with each tee; stopping the column under the 4 in. flange and
 * starting it again on top misdraws it. `building.setBeamBlockouts` (or
 * `blockouts` on `building.beam`) cuts each blockout out of the tee's body:
 * the 3D view, sections, plan, the takeoff, IFC export and the clash checks
 * all leave it out, so the same column through the blocked-out tees is no
 * clash. Nothing is special-cased by name: the solids no longer overlap.
 *
 * Two 12DT34 tees (4 in. flange, stems 6 ft apart; typical PCI Design
 * Handbook proportions, to confirm against the precaster's shop drawings)
 * span 40 ft, 12 ft on centre, their tops on Level 2. An 18 in. square
 * precast column stands on a pad footing at the joint between them, 30 ft
 * along, and runs on up to Level 3. The script reports the structure check
 * against the column before (DT-A and DT-B each clash with it), blocks out
 * each tee's flange 20 in. long and 10 in. deep (1 in. clear of the column
 * all round: DT-A's right side looking along it, DT-B's left), checks again
 * (nothing), reads the blockouts back and reports the precast concrete the
 * two blockouts took out of the takeoff: 2 x 4 x 10 x 20 = 1,600 in3, 0.93 ft3.
 * A blockout deep enough to cut a stem away is refused in words.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- double-tee-column-blockout`.
 */
import { building, checks, cost, defineScript, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other precast examples.
const X0 = 1240;
const Y0 = 1100;
const at = (xIn: number, yFt: number) => ({ x: inch(X0 * 12 + xIn), y: ft(Y0 + yFt) });
const SPAN = 40;
/** The column's centre along the tees, ft, and its size, in. */
const COLUMN_AT = 30;
const COLUMN = 18;
/** Clear space round the column inside each blockout, in. */
const CLEAR = 1;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "wall", "slab", "element_type", "component"] },
  parameters: {},
  notes: { publicNote: "A continuous precast column up through the joint between two double tees, each tee's flange blocked out round it." },
  run(ctx) {
    const l1 = building.level(ctx, { name: "DT Blockout Level 1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "DT Blockout Level 2", elevation: ft(11) });
    const l3 = building.level(ctx, { name: "DT Blockout Level 3", elevation: ft(22) });

    // Two tees side by side, 12 ft on centre, running north: the joint between them is 72 in. east of DT-A's line.
    const dtA = building.beam(ctx, { level: l2, from: at(0, 0), to: at(0, SPAN), section: "12DT34", mark: "DT-A" });
    const dtB = building.beam(ctx, { level: l2, from: at(144, 0), to: at(144, SPAN), section: "12DT34", mark: "DT-B" });
    // One column from its footing on Level 1 straight up through the deck to Level 3.
    building.footing(ctx, { level: l1, at: at(72, COLUMN_AT), width: ft(5), thickness: inch(18), mark: "F-5" });
    const column = building.column(ctx, { level: l1, topLevel: l3, at: at(72, COLUMN_AT), section: "PC18X18", mark: "PC-5" });

    const structure = () => checks.clashReport(ctx, { ids: [column], involving: true, types: ["structure"], detail: "full", maxFindings: 20 });
    const concrete = () => cost.takeoff(ctx).filter((t) => t.classId === "struct.beam_precast" && t.measure.key === "qto.volume").reduce((s, t) => s + t.value, 0);
    ctx.report("Before: the column through two whole tees", structure());
    const before = concrete();

    // Each tee's flange blocked out round the column: looking north along the tees, the joint is DT-A's right and DT-B's left.
    const blockout = (side: "left" | "right") => ({ along: ft(COLUMN_AT), side, length: inch(COLUMN + 2 * CLEAR), depth: inch(COLUMN / 2 + CLEAR) });
    building.setBeamBlockouts(ctx, dtA, [blockout("right")]);
    building.setBeamBlockouts(ctx, dtB, [blockout("left")]);
    ctx.report("After: the column through the blocked-out tees", structure());
    ctx.report("DT-A's blockouts", building.beamBlockouts(ctx, dtA));

    // 1 m3 = 35.3147 ft3.
    ctx.report("Precast concrete the blockouts took out", { ft3: Math.round((before - concrete()) * 35.3147 * 100) / 100 });

    // A blockout 41 in. in from DT-B's left flange edge would cut its left stem away entirely.
    let refused = "";
    try {
      building.setBeamBlockouts(ctx, dtB, [{ ...blockout("left"), depth: inch(41) }]);
    } catch (err) {
      refused = err instanceof Error ? err.message : String(err);
    }
    ctx.report("Refused", refused);
    ctx.label("Block out two double tees' flanges round a column at their joint");
  },
});
