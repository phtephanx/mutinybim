/**
 * Discipline plan labels: tags clear of a panel's working space, and no
 * framing sizes on the power and mechanical plans.
 *
 * The script models a small electrical room framed by steel beams, puts a
 * panel on its north wall (its NEC 110.26 working space is drawn dashed in
 * front of it, with its name inside) and draws three plans of the room:
 *
 * - a power plan (electrical, 1/8" = 1'-0"). documents.autoTag tags the
 *   panel with a leader. The tag keeps clear of the words the plan prints on
 *   its own: the working space's name, equipment marks and the rest. When no
 *   spot near the panel is clear, the tag moves further off on its leader;
 * - a mechanical plan of the same room. The beams print halftone as the
 *   building behind the work, without their sizes;
 * - a framing plan (structure), which prints each beam's size.
 *
 * A discipline plan prints another discipline's members (beams, columns,
 * walls, slabs, footings) without their automatic labels. To show them, list
 * the discipline in `showReferenceDisciplines` (`["structure"]`, or `["all"]`)
 * or give the members a category override that sets their tone.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- discipline-plan-labels`.
 */
import { defineScript, units, building, equipment, documents } from "@permitzip/bim-script";

const ft = units.ft;
// Clear of the building in the Showcase demo.
const at = (x: number, y: number) => ({ x: ft(1600 + x), y: ft(1600 + y) });
// Each plan shows the room and a margin around it.
const crop = { from: at(-6, -4), to: at(20, 16) };

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Tag a panel clear of its working space and show framing sizes on the framing plan only." },
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 2", elevation: ft(12) });

    // A 14 ft x 10 ft electrical room.
    building.walls(ctx, { level, points: [at(0, 0), at(14, 0), at(14, 10), at(0, 10)], closed: true, thickness: units.in(6), height: ft(9) });
    building.room(ctx, { level, number: "201", name: "Electrical", outline: [at(0, 0), at(14, 0), at(14, 10), at(0, 10)] });

    // Steel framing over the room: two beams across it.
    building.beam(ctx, { level, from: at(-1, 3), to: at(15, 3), section: "W16X26", mark: "B1" });
    building.beam(ctx, { level, from: at(-1, 7), to: at(15, 7), section: "W16X26", mark: "B2" });

    // The panel on the north wall: its working space is in front of it, inside the room.
    const panel = equipment.place(ctx, { level, type: "builtin:panelboard-125-208-1ph@3", at: at(4, 9.5), onWall: "nearest", height: units.in(48), mark: "LP-2" });

    // Power plan: tag the panel. The tag keeps off the working space's name, on a leader.
    const power = documents.planView(ctx, { level, name: "Level 2 - Power", scale: 96, discipline: "electrical", crop });
    const tags = documents.autoTag(ctx, { view: power, categories: ["equipment"], leaders: "always", only: [panel.id] });

    // Mechanical plan: the beams show as the building behind the work, without their sizes.
    const mechanical = documents.planView(ctx, { level, name: "Level 2 - Mechanical", scale: 96, discipline: "mechanical", crop });
    // Framing plan: the structural engineer's own plan prints every size.
    const framing = documents.planView(ctx, { level, name: "Level 2 - Framing", scale: 96, discipline: "structure", crop });

    const sheet = documents.sheet(ctx, { number: "E-901", name: "Electrical room plans" });
    documents.place(ctx, sheet, power, { x: units.mm(150), y: units.mm(200) });
    documents.place(ctx, sheet, mechanical, { x: units.mm(350), y: units.mm(200) });
    documents.place(ctx, sheet, framing, { x: units.mm(550), y: units.mm(200) });

    ctx.report("Tags", { tagged: tags.tagged, unplaced: tags.skipped.map((s) => s.elementId) });
    ctx.label(`${tags.tagged} panel tag on the power plan, clear of its working space; beam sizes on the framing plan only`);
  },
});
