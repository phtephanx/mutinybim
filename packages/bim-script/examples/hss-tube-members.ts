// SPDX-License-Identifier: Apache-2.0
/**
 * Square and rectangular steel tubes drawn as hollow members.
 *
 * A tube is a beam or a column whose section has a void: its outline, and a
 * `sectionHole` wholly inside it. `building.hollowRectangle` gives both from the
 * outside size and the wall. This script draws three members and reads their
 * volume back from schedules:
 *
 * - T-B1: an 8 x 4 in. tube with a 1/4 in. wall (HSS8X4X1/4), 12 ft long.
 *   Net section 32 - 7.5 x 3.5 = 5.75 in2, so 828 in3.
 * - S-B1: a solid 8 x 4 in. bar the same length for comparison, 32 in2 and
 *   4,608 in3. The tube is 18% of it.
 * - T-C1: a 6 x 6 in. tube column with a 3/8 in. wall, 10 ft tall. Net
 *   section 36 - 5.25 x 5.25 = 8.4375 in2, so 1,012.5 in3.
 *
 * Corners are square: a rolled tube's rounded corners are not drawn, so the
 * drawn area is a little over a tabulated one. The wall drawn is the nominal
 * wall. Design thickness and capacity depend on the product standard.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- hss-tube-members`.
 */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Far outside the Showcase campus and the other examples.
const X0 = 1900;
const Y0 = 1700;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
const M3_PER_IN3 = 1.6387064e-5;
const BEAMS = "Tube Beam Volumes";
const COLUMNS = "Tube Column Volumes";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "view", "element_type", "opening", "room", "organization"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const l1 = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const l2 = named("Level 2") ?? building.level(ctx, { name: "Level 2", elevation: ft(11) });

    const beamTube = building.hollowRectangle(ctx, { for: "beam", width: inch(4), depth: inch(8), wall: inch(0.25) });
    const beam = building.beam(ctx, { classId: "struct.beam_steel", level: l2, from: at(0, 0), to: at(12, 0), ...beamTube, label: "HSS8X4X1/4", mark: "T-B1" });
    const bar = building.beam(ctx, { classId: "struct.beam_steel", level: l2, from: at(0, 10), to: at(12, 10), outline: beamTube.outline, label: "8x4 bar", mark: "S-B1" });

    const post = building.hollowRectangle(ctx, { for: "column", width: inch(6), depth: inch(6), wall: inch(0.375) });
    const column = building.column(ctx, { classId: "struct.column_steel", columnMaterial: "steel", level: l1, at: at(20, 0), height: ft(10), ...post, mark: "T-C1" });

    const groupId = ctx.id("hss-tube-members");
    ctx.edit({ type: "create_group", groupId, name: "Example tubes and bar" });
    ctx.edit({ type: "assign_elements_to_group", groupId, ids: [beam, bar, column] });
    for (const [name, cls] of [[BEAMS, "struct.beam"], [COLUMNS, "struct.column"]] as const) {
      documents.schedule(ctx, {
        name,
        classes: [cls],
        columns: [
          "mark",
          { id: "qto.volume", kind: "field", path: "qto.volume", heading: "VOLUME", unit: "m3" },
        ],
        filters: [{ path: "group_id", op: "equals", value: groupId }],
        sort: ["mark"],
      });
    }
    const in3 = (m3: unknown) => (typeof m3 === "number" ? Math.round((m3 / M3_PER_IN3) * 100) / 100 : null);
    const rows = (name: string) => documents.scheduleRows(ctx, name).rows.map((r) => ({ mark: r.cells["mark"], cubicInches: in3(r.cells["qto.volume"]) }));
    ctx.report("Tube volumes", { beams: rows(BEAMS), columns: rows(COLUMNS) });
    ctx.note({ publicNote: "Draw rectangular tubes as hollow beams and columns and read their net volume from schedules." });
    ctx.label("Hollow tubes: a beam, a solid bar for comparison and a column");
  },
});
